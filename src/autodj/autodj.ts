import { bpmCompatibility } from '../analysis/compatibility.ts';
import type { ActionGateway, DjContext } from '../actions/gateway.ts';
import type { DjAction } from '../actions/actions.ts';
import type { DeckId, Track } from '../core/types.ts';

/** Picks a track id when the queue is empty. Must be fast and synchronous. */
export type NextTrackSelector = (ctx: DjContext, current: Track | null) => string | null;

export interface AutoDjOptions {
  /** Crossfade length in seconds. */
  transitionSec: number;
  /** The two decks AutoDJ alternates between. They are put on opposite crossfader sides. */
  decks: [DeckId, DeckId];
  /** Beatmatch the incoming track when the tempo gap is small enough. */
  matchTempo: boolean;
  /** Largest pitch change (in %) AutoDJ applies when beatmatching. */
  maxPitchPct: number;
}

export interface AutoDjEvent {
  kind: 'started' | 'stopped' | 'loaded' | 'skipped' | 'transition' | 'idle' | 'error';
  message: string;
}

type Phase = 'idle' | 'playing' | 'transition';

/**
 * Deterministic two-deck AutoDJ. It works with no AI at all and is the safety net
 * that AFK mode hands over to. Drive it with `tick(dt)` from the scheduler after
 * `engine.advance(dt)`.
 */
export class AutoDj {
  readonly options: AutoDjOptions;
  private readonly ctx: DjContext;
  private readonly gateway: ActionGateway;
  private selector: NextTrackSelector | null;
  private enabled = false;
  private phase: Phase = 'idle';
  private live: DeckId | null = null;
  private incoming: DeckId | null = null;
  private fadeElapsed = 0;
  private fadeLength = 0;
  private fadeFrom = 0;
  private fadeTo = 0;
  private readonly events: AutoDjEvent[] = [];

  constructor(
    ctx: DjContext,
    gateway: ActionGateway,
    options: Partial<AutoDjOptions> = {},
    selector: NextTrackSelector | null = null,
  ) {
    this.ctx = ctx;
    this.gateway = gateway;
    this.selector = selector;
    this.options = { transitionSec: 8, decks: ['A', 'B'], matchTempo: true, maxPitchPct: 8, ...options };
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get liveDeck(): DeckId | null {
    return this.live;
  }

  log(): readonly AutoDjEvent[] {
    return this.events;
  }

  setSelector(selector: NextTrackSelector | null): void {
    this.selector = selector;
  }

  start(): void {
    if (this.enabled) return;
    const [a, b] = this.options.decks;
    this.act({ type: 'setCrossfaderSide', deck: a, side: 'left' });
    this.act({ type: 'setCrossfaderSide', deck: b, side: 'right' });
    this.enabled = true;
    // Adopt a deck that is already playing so taking over never interrupts the music.
    const playing = this.options.decks.find((d) => this.ctx.engine.deck(d).playing);
    this.live = playing ?? null;
    this.phase = playing ? 'playing' : 'idle';
    this.emit('started', playing ? `took over deck ${playing}` : 'started');
  }

  /** Stop automating. Playback is left exactly as it is. */
  stop(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.emit('stopped', 'stopped; playback left running');
  }

  tick(dtSec: number): void {
    if (!this.enabled) return;
    try {
      this.step(dtSec);
    } catch (e) {
      this.emit('error', e instanceof Error ? e.message : String(e));
    }
  }

  private step(dt: number): void {
    const { engine } = this.ctx;

    if (this.phase === 'transition' && this.live && this.incoming) {
      this.fadeElapsed += dt;
      const t = Math.min(1, this.fadeElapsed / this.fadeLength);
      this.act({ type: 'setCrossfader', value: this.fadeFrom + (this.fadeTo - this.fadeFrom) * t });
      if (t >= 1 || !engine.deck(this.live).playing) {
        this.act({ type: 'setCrossfader', value: this.fadeTo });
        this.act({ type: 'pause', deck: this.live });
        this.live = this.incoming;
        this.incoming = null;
        this.phase = 'playing';
      }
      return;
    }

    if (!this.live || !engine.deck(this.live).playing) {
      this.startFresh();
      return;
    }

    if (engine.remainingSec(this.live) <= this.options.transitionSec) {
      this.beginTransition();
    }
  }

  private startFresh(): void {
    const deck = this.options.decks.find((d) => !this.ctx.engine.deck(d).playing);
    if (!deck) return;
    const track = this.loadNext(deck);
    if (!track) {
      if (this.phase !== 'idle') this.emit('idle', 'nothing left to play');
      this.phase = 'idle';
      this.live = null;
      return;
    }
    this.act({ type: 'setGain', deck, gain: 1 });
    this.act({ type: 'setCrossfader', value: this.sideValue(deck) });
    this.act({ type: 'play', deck });
    this.live = deck;
    this.phase = 'playing';
  }

  private beginTransition(): void {
    const live = this.live!;
    const other = this.options.decks.find((d) => d !== live)!;
    if (this.ctx.engine.deck(other).playing) return; // someone else is using it; just let live play out
    const track = this.loadNext(other);
    if (!track) {
      this.phase = 'playing';
      return;
    }
    this.beatmatch(live, other, track);
    this.act({ type: 'setGain', deck: other, gain: 1 });
    this.act({ type: 'play', deck: other });
    this.incoming = other;
    // Glide from wherever the crossfader is now (it may have been moved by hand).
    this.fadeFrom = this.ctx.engine.mixerState().crossfader;
    this.fadeTo = this.sideValue(other);
    this.fadeElapsed = 0;
    this.fadeLength = Math.max(0.5, Math.min(this.options.transitionSec, this.ctx.engine.remainingSec(live)));
    this.phase = 'transition';
    this.emit('transition', `deck ${live} → deck ${other} over ${this.fadeLength.toFixed(1)}s`);
  }

  private beatmatch(live: DeckId, incoming: DeckId, track: Track): void {
    if (!this.options.matchTempo || !track.bpm) return;
    const liveBpm = this.ctx.engine.effectiveBpm(live);
    if (!liveBpm) return;
    const m = bpmCompatibility(liveBpm, track.bpm);
    if (!m || Math.abs(m.pitchChangePct) > this.options.maxPitchPct) return;
    const target = track.bpm * (liveBpm / m.effectiveBpm);
    this.act({ type: 'setTempo', deck: incoming, bpm: target });
  }

  /** Take tracks from the queue (or the selector) until one loads. Skips unavailable ones. */
  private loadNext(deck: DeckId): Track | null {
    const { queue, library, engine } = this.ctx;
    const current = this.live ? engine.deck(this.live).track : null;
    for (let attempt = 0; attempt < 50; attempt++) {
      let id = queue.peek();
      if (id !== undefined) this.act({ type: 'queueRemove', trackId: id });
      else id = this.selector?.(this.ctx, current) ?? undefined;
      if (id === undefined) return null;
      if (!library.isPlayable(id)) {
        this.emit('skipped', `skipped ${id}: unavailable`);
        continue;
      }
      const r = this.gateway.submit('autodj', { type: 'loadTrack', deck, trackId: id });
      if (!r.ok) {
        this.emit('skipped', `skipped ${id}: ${r.error}`);
        continue;
      }
      const track = engine.deck(deck).track!;
      this.emit('loaded', `loaded "${track.title}" on deck ${deck}`);
      return track;
    }
    return null;
  }

  private sideValue(deck: DeckId): number {
    return this.ctx.engine.deck(deck).crossfaderSide === 'left' ? -1 : 1;
  }

  private act(action: DjAction): void {
    const r = this.gateway.submit('autodj', action);
    if (!r.ok) throw new Error(r.error);
  }

  private emit(kind: AutoDjEvent['kind'], message: string): void {
    this.events.push({ kind, message });
    if (this.events.length > 1000) this.events.shift();
  }
}
