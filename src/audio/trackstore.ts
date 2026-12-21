import { detectBpm } from '../analysis/bpm.ts';
import { computePeaks } from '../analysis/waveform.ts';
import type { Track } from '../core/types.ts';
import type { BufferSource } from './webaudio.ts';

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

/**
 * Keeps the user's local files and a small LRU of decoded audio, so a large
 * library doesn't hold every track in memory at once.
 */
export class LocalTrackStore implements BufferSource {
  private readonly ctx: BaseAudioContext;
  private readonly files = new Map<string, Blob>();
  private readonly decoded = new Map<string, AudioBuffer>();
  private readonly pending = new Map<string, Promise<AudioBuffer | undefined>>();
  private readonly maxDecoded: number;
  /** Track ids that must stay decoded (loaded on decks / next in queue). */
  private pinned = new Set<string>();
  onError: (trackId: string, message: string) => void = () => {};

  constructor(ctx: BaseAudioContext, maxDecoded = 8) {
    this.ctx = ctx;
    this.maxDecoded = maxDecoded;
  }

  /** Decode, analyse and register a file. Returns null if it isn't decodable audio. */
  async import(file: File, id = crypto.randomUUID()): Promise<ImportedTrack | null> {
    let buffer: AudioBuffer;
    try {
      buffer = await this.ctx.decodeAudioData(await file.arrayBuffer());
    } catch {
      return null;
    }
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    // Skip a likely-quiet intro; analyse up to 2 minutes.
    const est = detectBpm(channels, buffer.sampleRate, { offsetSec: Math.min(30, buffer.duration * 0.15), maxSeconds: 120 });
    const peaks = computePeaks(channels, 1000);
    const { artist, title } = parseFileName(file.name);
    this.files.set(id, file);
    this.remember(id, buffer);
    const track: Track = {
      id,
      title,
      artist,
      durationSec: buffer.duration,
      source: 'local',
      ...(est && { bpm: est.bpm, analysisConfidence: est.confidence }),
    };
    return { track, peaks };
  }

  get(trackId: string): AudioBuffer | undefined {
    const b = this.decoded.get(trackId);
    if (b) {
      // refresh LRU position
      this.decoded.delete(trackId);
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
    const file = this.files.get(trackId);
    if (!file) return Promise.resolve(undefined);
    const p = file
      .arrayBuffer()
      .then((ab) => this.ctx.decodeAudioData(ab))
      .then((b) => {
        this.remember(trackId, b);
        return b;
      })
      .catch((e: unknown) => {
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
    for (const id of this.pinned) this.request(id);
  }

  private remember(id: string, buffer: AudioBuffer): void {
    this.decoded.set(id, buffer);
    for (const key of this.decoded.keys()) {
      if (this.decoded.size <= this.maxDecoded) break;
      if (!this.pinned.has(key) && key !== id) this.decoded.delete(key);
    }
  }
}
