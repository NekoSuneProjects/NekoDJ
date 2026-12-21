import type { CuePoint, DeckId } from '../core/types.ts';
import type { CrossfaderSide, EqBand } from '../engine/engine.ts';
import type { Permission } from './permissions.ts';

/** Every change to the DJ session that automation or the UI can request. */
export type DjAction =
  | { type: 'loadTrack'; deck: DeckId; trackId: string }
  | { type: 'play'; deck: DeckId }
  | { type: 'pause'; deck: DeckId }
  | { type: 'seek'; deck: DeckId; positionSec: number }
  | { type: 'addCue'; deck: DeckId; cue: CuePoint }
  | { type: 'setTempo'; deck: DeckId; bpm: number | null }
  | { type: 'setGain'; deck: DeckId; gain: number }
  | { type: 'setEq'; deck: DeckId; band: EqBand; db: number }
  | { type: 'setCrossfaderSide'; deck: DeckId; side: CrossfaderSide }
  | { type: 'setCrossfader'; value: number }
  | { type: 'queueAdd'; trackId: string; position?: number }
  | { type: 'queueRemove'; trackId: string };

export function requiredPermission(action: DjAction): Permission {
  switch (action.type) {
    case 'loadTrack':
      return 'deck.load';
    case 'play':
    case 'pause':
    case 'seek':
      return 'deck.transport';
    case 'addCue':
      return 'deck.cue';
    case 'setTempo':
      return 'deck.tempo';
    case 'setGain':
      return 'mixer.levels';
    case 'setEq':
      return 'mixer.eq';
    case 'setCrossfaderSide':
    case 'setCrossfader':
      return 'mixer.crossfader';
    case 'queueAdd':
    case 'queueRemove':
      return 'queue.edit';
  }
}

export function describeAction(a: DjAction): string {
  switch (a.type) {
    case 'loadTrack':
      return `load ${a.trackId} on deck ${a.deck}`;
    case 'play':
    case 'pause':
      return `${a.type} deck ${a.deck}`;
    case 'seek':
      return `seek deck ${a.deck} to ${a.positionSec.toFixed(1)}s`;
    case 'addCue':
      return `cue on deck ${a.deck} at ${a.cue.positionSec.toFixed(1)}s`;
    case 'setTempo':
      return `tempo deck ${a.deck} → ${a.bpm === null ? 'native' : a.bpm.toFixed(1) + ' BPM'}`;
    case 'setGain':
      return `gain deck ${a.deck} → ${a.gain.toFixed(2)}`;
    case 'setEq':
      return `EQ ${a.band} deck ${a.deck} → ${a.db} dB`;
    case 'setCrossfaderSide':
      return `deck ${a.deck} crossfader side → ${a.side}`;
    case 'setCrossfader':
      return `crossfader → ${a.value.toFixed(2)}`;
    case 'queueAdd':
      return `queue ${a.trackId}`;
    case 'queueRemove':
      return `unqueue ${a.trackId}`;
  }
}

/**
 * A suggestion. It changes nothing until a user accepts it, at which point
 * its actions are submitted through the gateway *as the user*.
 */
export interface Recommendation {
  id: string;
  summary: string;
  rationale: string[];
  /** 0..1. Shown to the user; never rounded up to certainty. */
  confidence: number;
  actions: DjAction[];
}
