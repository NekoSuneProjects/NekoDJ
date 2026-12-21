import { detectBpm } from '../analysis/bpm.ts';
import { computePeaks } from '../analysis/waveform.ts';
import type { Track } from '../core/types.ts';
import type { BufferSource } from './webaudio.ts';

/**
 * Where a track's bytes come from (a picked file, a folder handle, a path on the
 * local server...). Loaded lazily, so a big library never sits in memory.
 */
export interface AudioOrigin {
  name: string;
  /** Stable identity used to skip duplicates, e.g. a full path or name+size+date. */
  key: string;
  load(): Promise<ArrayBuffer>;
}

export interface ImportedTrack {
  track: Track;
  peaks: Float32Array;
}

/** "Artist - Title.mp3" → { artist, title }. */
export function parseFileName(name: string): { artist: string; title: string } {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const m = /^(.+?)\s+-\s+(.+)$/.exec(base);
  return m ? { artist: m[1]!.trim(), title: m[2]!.trim() } : { artist: 'Unknown artist', title: base || 'Untitled' };
}

/** Decode once and work out duration, BPM (with confidence) and a waveform overview. */
export async function analyseAudio(ctx: BaseAudioContext, origin: AudioOrigin, id: string): Promise<ImportedTrack & { buffer: AudioBuffer }> {
  const buffer = await ctx.decodeAudioData(await origin.load());
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  // Skip a likely-quiet intro; analyse up to 2 minutes.
  const est = detectBpm(channels, buffer.sampleRate, { offsetSec: Math.min(30, buffer.duration * 0.15), maxSeconds: 120 });
  const peaks = computePeaks(channels, 1000);
  const { artist, title } = parseFileName(origin.name);
  const track: Track = {
    id,
    title,
    artist,
    durationSec: buffer.duration,
    source: 'local',
    ...(est && { bpm: est.bpm, analysisConfidence: est.confidence }),
  };
  return { track, peaks, buffer };
}

/**
 * Knows where every track's audio lives and keeps a small LRU of decoded audio.
 */
export class LocalTrackStore implements BufferSource {
  private readonly ctx: BaseAudioContext;
  private readonly origins = new Map<string, AudioOrigin>();
  private readonly byKey = new Map<string, string>();
  private readonly decoded = new Map<string, AudioBuffer>();
  private readonly pending = new Map<string, Promise<AudioBuffer | undefined>>();
  private readonly maxDecoded: number;
  /** Track ids that must stay decoded (loaded on decks / next in queue). */
  private pinned = new Set<string>();
  /** Tracks whose audio couldn't be read; not retried until re-registered or `retry`. */
  private readonly failed = new Set<string>();
  onError: (trackId: string, message: string) => void = () => {};

  constructor(ctx: BaseAudioContext, maxDecoded = 8) {
    this.ctx = ctx;
    this.maxDecoded = maxDecoded;
  }

  /** Track id already registered for this origin key, if any. */
  idForKey(key: string): string | undefined {
    return this.byKey.get(key);
  }

  /** Register (or re-point) where a track's audio comes from, without decoding it. */
  register(id: string, origin: AudioOrigin): void {
    const old = this.origins.get(id);
    if (old) this.byKey.delete(old.key);
    this.origins.set(id, origin);
    this.byKey.set(origin.key, id);
    this.failed.delete(id);
  }

  /** Allow another attempt at tracks that failed (e.g. after folder access was granted). */
  retry(ids?: Iterable<string>): void {
    if (!ids) this.failed.clear();
    else for (const id of ids) this.failed.delete(id);
  }

  hasFailed(id: string): boolean {
    return this.failed.has(id);
  }

  unregister(id: string): void {
    const o = this.origins.get(id);
    if (o) this.byKey.delete(o.key);
    this.origins.delete(id);
    this.decoded.delete(id);
  }

  /** Decode, analyse and register. Throws if the audio can't be read or decoded. */
  async import(origin: AudioOrigin, id = crypto.randomUUID()): Promise<ImportedTrack> {
    const { track, peaks, buffer } = await analyseAudio(this.ctx, origin, id);
    this.register(id, origin);
    this.remember(id, buffer);
    return { track, peaks };
  }

  get(trackId: string): AudioBuffer | undefined {
    const b = this.decoded.get(trackId);
    if (b) {
      this.decoded.delete(trackId); // refresh LRU position
      this.decoded.set(trackId, b);
    }
    return b;
  }

  request(trackId: string): void {
    void this.ensure(trackId);
  }

  ensure(trackId: string): Promise<AudioBuffer | undefined> {
    const have = this.decoded.get(trackId);
    if (have) return Promise.resolve(have);
    const inflight = this.pending.get(trackId);
    if (inflight) return inflight;
    const origin = this.origins.get(trackId);
    if (!origin || this.failed.has(trackId)) return Promise.resolve(undefined);
    const p = origin
      .load()
      .then((ab) => this.ctx.decodeAudioData(ab))
      .then((b) => {
        this.remember(trackId, b);
        return b;
      })
      .catch((e: unknown) => {
        this.failed.add(trackId);
        this.onError(trackId, e instanceof Error ? e.message : String(e));
        return undefined;
      })
      .finally(() => this.pending.delete(trackId));
    this.pending.set(trackId, p);
    return p;
  }

  /** Keep these decoded (and start decoding them now). */
  pin(trackIds: Iterable<string>): void {
    this.pinned = new Set(trackIds);
    for (const id of this.pinned) if (this.origins.has(id)) this.request(id);
  }

  private remember(id: string, buffer: AudioBuffer): void {
    this.decoded.set(id, buffer);
    for (const key of this.decoded.keys()) {
      if (this.decoded.size <= this.maxDecoded) break;
      if (!this.pinned.has(key) && key !== id) this.decoded.delete(key);
    }
  }
}
