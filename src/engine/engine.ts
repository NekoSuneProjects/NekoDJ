import { DECK_IDS, type CuePoint, type DeckId, type Track } from '../core/types.ts';

export type EqBand = 'low' | 'mid' | 'high';
export type CrossfaderSide = 'left' | 'right' | 'thru';

/** EQ is stored in dB: -26 is a full kill, +6 is the maximum boost. */
export const EQ_MIN_DB = -26;
export const EQ_MAX_DB = 6;
/** Tempo can move a track at most ±50% from its native BPM. */
export const MAX_TEMPO_CHANGE = 0.5;

export interface DeckState {
  id: DeckId;
  track: Track | null;
  positionSec: number;
  playing: boolean;
  /** Playback BPM. null means "native speed" (or the track's BPM is unknown). */
  tempoBpm: number | null;
  cuePoints: CuePoint[];
  /** Channel fader, 0..1. */
  gain: number;
  eq: Record<EqBand, number>;
  crossfaderSide: CrossfaderSide;
  /** True while the audio backend is still preparing this deck's audio; time does not advance. */
  buffering: boolean;
}

export interface MixerState {
  /** -1 = fully left, +1 = fully right. */
  crossfader: number;
  master: number;
}

export interface EngineSnapshot {
  decks: Record<DeckId, DeckState>;
  mixer: MixerState;
  history: Track[];
}

export interface EngineEvents {
  trackStarted: { deck: DeckId; track: Track };
  trackEnded: { deck: DeckId; track: Track };
}

type Listener<K extends keyof EngineEvents> = (e: EngineEvents[K]) => void;

function inRange(v: number, min: number, max: number): boolean {
  return Number.isFinite(v) && v >= min && v <= max;
}

function assert(cond: boolean, msg: string): asserts cond {
  if (!cond) throw new RangeError(msg);
}

/**
 * Headless four-deck engine: owns deck and mixer state and advances playback time.
 * It produces no sound by itself; an audio backend renders from this state.
 * Methods validate their own input as a last line of defence; callers outside the
 * engine should go through the ActionGateway, which also checks permissions.
 */
export class DjEngine {
  private readonly decks: Record<DeckId, DeckState>;
  private readonly mixer: MixerState = { crossfader: 0, master: 1 };
  private readonly history: Track[] = [];
  private readonly startedSinceLoad = new Set<DeckId>();
  private readonly listeners: { [K in keyof EngineEvents]: Set<Listener<K>> } = {
    trackStarted: new Set(),
    trackEnded: new Set(),
  };

  constructor() {
    const sides: Record<DeckId, CrossfaderSide> = { A: 'left', B: 'right', C: 'thru', D: 'thru' };
    const make = (id: DeckId): DeckState => ({
      id,
      track: null,
      positionSec: 0,
      playing: false,
      tempoBpm: null,
      cuePoints: [],
      gain: 1,
      eq: { low: 0, mid: 0, high: 0 },
      crossfaderSide: sides[id],
      buffering: false,
    });
    this.decks = { A: make('A'), B: make('B'), C: make('C'), D: make('D') };
  }

  on<K extends keyof EngineEvents>(event: K, fn: Listener<K>): () => void {
    this.listeners[event].add(fn);
    return () => this.listeners[event].delete(fn);
  }

  private emit<K extends keyof EngineEvents>(event: K, payload: EngineEvents[K]): void {
    for (const fn of this.listeners[event]) {
      try {
        fn(payload);
      } catch {
        // A faulty listener must never break playback.
      }
    }
  }

  deck(id: DeckId): Readonly<DeckState> {
    return this.decks[id];
  }

  mixerState(): Readonly<MixerState> {
    return this.mixer;
  }

  snapshot(): EngineSnapshot {
    return structuredClone({ decks: this.decks, mixer: this.mixer, history: this.history });
  }

  playbackRate(id: DeckId): number {
    const d = this.decks[id];
    if (!d.track?.bpm || d.tempoBpm === null) return 1;
    return d.tempoBpm / d.track.bpm;
  }

  /** Seconds of the track left at the current playback rate. */
  remainingSec(id: DeckId): number {
    const d = this.decks[id];
    if (!d.track) return 0;
    return Math.max(0, d.track.durationSec - d.positionSec) / this.playbackRate(id);
  }

  /** Current BPM heard from the deck, or null if unknown. */
  effectiveBpm(id: DeckId): number | null {
    const d = this.decks[id];
    return d.tempoBpm ?? d.track?.bpm ?? null;
  }

  crossfaderGain(side: CrossfaderSide): number {
    if (side === 'thru') return 1;
    // Constant-power curve.
    const t = (this.mixer.crossfader + 1) / 2;
    return side === 'left' ? Math.cos((t * Math.PI) / 2) : Math.sin((t * Math.PI) / 2);
  }

  /** Effective output level of a deck (0 if paused). */
  outputLevel(id: DeckId): number {
    const d = this.decks[id];
    if (!d.playing || !d.track) return 0;
    return d.gain * this.crossfaderGain(d.crossfaderSide) * this.mixer.master;
  }

  isAudible(id: DeckId): boolean {
    return this.outputLevel(id) > 0.001;
  }

  loadTrack(id: DeckId, track: Track): void {
    const d = this.decks[id];
    assert(!d.playing, `Deck ${id} is playing; pause it before loading a new track`);
    d.track = { ...track };
    d.positionSec = 0;
    d.tempoBpm = null;
    d.cuePoints = [];
    this.startedSinceLoad.delete(id);
  }

  eject(id: DeckId): void {
    const d = this.decks[id];
    assert(!d.playing, `Deck ${id} is playing; pause it before ejecting`);
    d.track = null;
    d.positionSec = 0;
    d.cuePoints = [];
    d.tempoBpm = null;
  }

  play(id: DeckId): void {
    const d = this.decks[id];
    assert(d.track !== null, `Deck ${id} has no track loaded`);
    if (d.positionSec >= d.track.durationSec) d.positionSec = 0;
    d.playing = true;
    if (!this.startedSinceLoad.has(id)) {
      this.startedSinceLoad.add(id);
      this.history.push({ ...d.track });
      this.emit('trackStarted', { deck: id, track: d.track });
    }
  }

  pause(id: DeckId): void {
    this.decks[id].playing = false;
  }

  seek(id: DeckId, positionSec: number): void {
    const d = this.decks[id];
    assert(d.track !== null, `Deck ${id} has no track loaded`);
    assert(inRange(positionSec, 0, d.track.durationSec), `Position ${positionSec}s is outside the track`);
    d.positionSec = positionSec;
  }

  addCue(id: DeckId, cue: CuePoint): void {
    const d = this.decks[id];
    assert(d.track !== null, `Deck ${id} has no track loaded`);
    assert(inRange(cue.positionSec, 0, d.track.durationSec), `Cue at ${cue.positionSec}s is outside the track`);
    d.cuePoints.push({ ...cue });
    d.cuePoints.sort((a, b) => a.positionSec - b.positionSec);
  }

  setTempo(id: DeckId, bpm: number | null): void {
    const d = this.decks[id];
    if (bpm === null) {
      d.tempoBpm = null;
      return;
    }
    assert(d.track?.bpm !== undefined, `Deck ${id} track has no known BPM`);
    const native = d.track.bpm;
    assert(
      inRange(bpm, native * (1 - MAX_TEMPO_CHANGE), native * (1 + MAX_TEMPO_CHANGE)),
      `Tempo ${bpm} is more than ${MAX_TEMPO_CHANGE * 100}% away from ${native}`,
    );
    d.tempoBpm = bpm;
  }

  setGain(id: DeckId, gain: number): void {
    assert(inRange(gain, 0, 1), `Gain must be 0..1, got ${gain}`);
    this.decks[id].gain = gain;
  }

  setEq(id: DeckId, band: EqBand, db: number): void {
    assert(inRange(db, EQ_MIN_DB, EQ_MAX_DB), `EQ must be ${EQ_MIN_DB}..${EQ_MAX_DB} dB, got ${db}`);
    this.decks[id].eq[band] = db;
  }

  setCrossfaderSide(id: DeckId, side: CrossfaderSide): void {
    this.decks[id].crossfaderSide = side;
  }

  setCrossfader(value: number): void {
    assert(inRange(value, -1, 1), `Crossfader must be -1..1, got ${value}`);
    this.mixer.crossfader = value;
  }

  setMaster(value: number): void {
    assert(inRange(value, 0, 1), `Master must be 0..1, got ${value}`);
    this.mixer.master = value;
  }

  /** Set by the audio backend while a track's audio is not ready yet. */
  setBuffering(id: DeckId, buffering: boolean): void {
    this.decks[id].buffering = buffering;
  }

  /** Advance playback clock. Called from the scheduler, never from an audio callback. */
  advance(dtSec: number): void {
    assert(inRange(dtSec, 0, 60), `dt must be 0..60s, got ${dtSec}`);
    for (const id of DECK_IDS) {
      const d = this.decks[id];
      if (!d.playing || !d.track || d.buffering) continue;
      d.positionSec += dtSec * this.playbackRate(id);
      if (d.positionSec >= d.track.durationSec) {
        d.positionSec = d.track.durationSec;
        d.playing = false;
        this.emit('trackEnded', { deck: id, track: d.track });
      }
    }
  }
}
