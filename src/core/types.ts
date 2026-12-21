export const DECK_IDS = ['A', 'B', 'C', 'D'] as const;
export type DeckId = (typeof DECK_IDS)[number];

export function isDeckId(value: unknown): value is DeckId {
  return typeof value === 'string' && (DECK_IDS as readonly string[]).includes(value);
}

/** A track known to the library. Analysis fields are optional and may be uncertain. */
export interface Track {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  /** Provider the track comes from, e.g. "local", "icecast-relay". */
  source: string;
  bpm?: number;
  /** Musical key in standard ("Am", "F#") or Camelot ("8A") notation. */
  key?: string;
  genre?: string;
  /** 0..1 perceived energy. */
  energy?: number;
  explicit?: boolean;
  /** False when the provider can't currently serve the track. Defaults to available. */
  available?: boolean;
  /** 0..1 confidence of bpm/key/energy analysis. Undefined means "not stated". */
  analysisConfidence?: number;
}

export interface CuePoint {
  positionSec: number;
  label?: string;
  /** Temporary cues are set by automation and not persisted. */
  temporary?: boolean;
}
