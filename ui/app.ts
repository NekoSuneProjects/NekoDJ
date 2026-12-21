import { DjSession, DECK_IDS, type DeckId, type DjAction } from '../src/index.ts';
import { WebAudioBackend } from '../src/audio/webaudio.ts';
import { LocalTrackStore } from '../src/audio/trackstore.ts';
import { toast } from './dom.ts';

const AUDIO_EXT = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|webm)$/i;

/** Wires the core session to Web Audio and holds UI-wide state. */
export class App {
  readonly session = new DjSession({ autodj: { transitionSec: 10 }, afk: { durationSec: 60 * 60 } });
  readonly ctx = new AudioContext({ latencyHint: 'playback' });
  readonly store = new LocalTrackStore(this.ctx);
  readonly audio = new WebAudioBackend(this.session.engine, this.store, this.ctx);
  readonly peaks = new Map<string, Float32Array>();
  readonly importing = { done: 0, total: 0 };
  private readonly libraryListeners = new Set<() => void>();
  private lastTime = 0;

  constructor() {
    this.store.onError = (id, msg) => {
      const t = this.session.library.get(id);
      toast(`Couldn't decode "${t?.title ?? id}": ${msg}`, 'error');
      this.session.library.setAvailability(id, false);
      this.libraryChanged();
    };
  }

  /** Submit an action as the user. Shows the reason when it is refused. */
  act(action: DjAction, reason?: string): boolean {
    const r = this.session.gateway.submit('user', action, reason);
    if (!r.ok) toast(r.error, 'error');
    return r.ok;
  }

  onLibraryChange(fn: () => void): () => void {
    this.libraryListeners.add(fn);
    return () => this.libraryListeners.delete(fn);
  }

  libraryChanged(): void {
    for (const fn of this.libraryListeners) fn();
  }

  async importFiles(files: File[]): Promise<void> {
    const audioFiles = files.filter((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name));
    if (audioFiles.length === 0) {
      toast('No audio files found in that selection');
      return;
    }
    this.importing.total += audioFiles.length;
    this.libraryChanged();
    for (const f of audioFiles) {
      const r = await this.store.import(f);
      this.importing.done++;
      if (!r) toast(`Couldn't decode ${f.name}`, 'error');
      else {
        this.session.library.add(r.track);
        this.peaks.set(r.track.id, r.peaks);
      }
      this.libraryChanged();
      await new Promise((res) => setTimeout(res, 0)); // let the UI breathe between tracks
    }
    if (this.importing.done >= this.importing.total) this.importing.done = this.importing.total = 0;
    this.libraryChanged();
  }

  /** The loudest playing deck, i.e. what listeners mostly hear. */
  liveDeck(exclude?: DeckId): DeckId | null {
    let best: DeckId | null = null;
    let level = 0.001;
    for (const id of DECK_IDS) {
      if (id === exclude) continue;
      const l = this.session.engine.outputLevel(id);
      if (l > level) {
        level = l;
        best = id;
      }
    }
    return best;
  }

  /** A deck that isn't playing, preferring the opposite crossfader side to the live deck. */
  freeDeck(): DeckId | null {
    const { engine } = this.session;
    const free = DECK_IDS.filter((d) => !engine.deck(d).playing);
    const live = this.liveDeck();
    if (!live) return free[0] ?? null;
    const liveSide = engine.deck(live).crossfaderSide;
    return free.find((d) => engine.deck(d).crossfaderSide !== liveSide && engine.deck(d).crossfaderSide !== 'thru') ?? free[0] ?? null;
  }

  /** Control-rate scheduler. Runs beside, never inside, the audio thread. */
  start(): void {
    this.lastTime = this.ctx.currentTime;
    setInterval(() => {
      const now = this.ctx.currentTime;
      const dt = Math.min(1, Math.max(0, now - this.lastTime));
      this.lastTime = now;
      if (this.ctx.state !== 'running') return;
      try {
        this.session.tick(dt);
      } catch (e) {
        console.error('tick failed', e);
      }
      const { engine, queue } = this.session;
      this.store.pin([
        ...DECK_IDS.flatMap((d) => (engine.deck(d).track ? [engine.deck(d).track!.id] : [])),
        ...queue.list().slice(0, 2),
      ]);
      this.audio.sync();
    }, 25);
  }
}
