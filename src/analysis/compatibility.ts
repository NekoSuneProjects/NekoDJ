import type { Track } from '../core/types.ts';

export interface CamelotKey {
  number: number; // 1..12
  letter: 'A' | 'B'; // A = minor, B = major
}

const MAJOR: Record<string, number> = {
  B: 1, 'F#': 2, Gb: 2, Db: 3, 'C#': 3, Ab: 4, 'G#': 4, Eb: 5, 'D#': 5, Bb: 6, 'A#': 6,
  F: 7, C: 8, G: 9, D: 10, A: 11, E: 12,
};
const MINOR: Record<string, number> = {
  'G#': 1, Ab: 1, 'D#': 2, Eb: 2, 'A#': 3, Bb: 3, F: 4, C: 5, G: 6, D: 7, A: 8, E: 9,
  B: 10, 'F#': 11, Gb: 11, 'C#': 12, Db: 12,
};

/** Parse "Am", "F#", "Bbm", "C minor", "8A" into Camelot notation. Returns null if unknown. */
export function toCamelot(key: string | undefined): CamelotKey | null {
  if (!key) return null;
  const k = key.trim();
  const camelot = /^(1[0-2]|[1-9])\s*([AB])$/i.exec(k);
  if (camelot) return { number: Number(camelot[1]), letter: camelot[2]!.toUpperCase() as 'A' | 'B' };
  const m = /^([A-Ga-g])([#b]?)\s*(m|min|minor|maj|major)?$/.exec(k);
  if (!m) return null;
  const root = m[1]!.toUpperCase() + (m[2] ?? '');
  const isMinor = m[3] !== undefined && m[3].startsWith('m') && !m[3].startsWith('maj');
  const n = (isMinor ? MINOR : MAJOR)[root];
  return n === undefined ? null : { number: n, letter: isMinor ? 'A' : 'B' };
}

export function formatCamelot(k: CamelotKey): string {
  return `${k.number}${k.letter}`;
}

/** Steps around the Camelot wheel (0..6). */
function wheelDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 12;
  return Math.min(d, 12 - d);
}

export interface KeyMatch {
  score: number; // 0..1
  relation: string;
}

/** Harmonic compatibility by the Camelot wheel. Null when either key is unknown. */
export function keyCompatibility(a: string | undefined, b: string | undefined): KeyMatch | null {
  const ka = toCamelot(a);
  const kb = toCamelot(b);
  if (!ka || !kb) return null;
  const dist = wheelDistance(ka.number, kb.number);
  if (ka.letter === kb.letter) {
    if (dist === 0) return { score: 1, relation: 'same key' };
    if (dist === 1) return { score: 0.9, relation: 'adjacent on the Camelot wheel' };
    if (dist === 2) return { score: 0.6, relation: 'two steps (energy shift)' };
  } else if (dist === 0) {
    return { score: 0.85, relation: 'relative major/minor' };
  } else if (dist === 1) {
    return { score: 0.5, relation: 'diagonal move' };
  }
  return { score: 0.15, relation: `${dist} steps apart, likely to clash` };
}

export interface BpmMatch {
  score: number; // 0..1
  /** BPM of `to` as it would mix against `from`, after half/double-time adjustment. */
  effectiveBpm: number;
  /** Percentage `to` must be pitched to match `from`. */
  pitchChangePct: number;
  halfOrDoubleTime: boolean;
}

export function bpmCompatibility(from: number | undefined, to: number | undefined): BpmMatch | null {
  if (!(from && from > 0) || !(to && to > 0)) return null;
  const candidates = [
    { bpm: to, hd: false },
    { bpm: to * 2, hd: true },
    { bpm: to / 2, hd: true },
  ];
  const best = candidates.reduce((x, y) => (Math.abs(y.bpm - from) < Math.abs(x.bpm - from) ? y : x));
  const pct = ((from - best.bpm) / best.bpm) * 100;
  const abs = Math.abs(pct);
  let score: number;
  if (abs <= 2) score = 1;
  else if (abs <= 6) score = 1 - ((abs - 2) / 4) * 0.5; // 1 -> 0.5
  else if (abs <= 10) score = 0.5 - ((abs - 6) / 4) * 0.4; // 0.5 -> 0.1
  else score = 0;
  if (best.hd) score *= 0.9;
  return { score, effectiveBpm: best.bpm, pitchChangePct: pct, halfOrDoubleTime: best.hd };
}

export interface Compatibility {
  /** 0..1 overall score from the data that is available. */
  score: number;
  /**
   * 0..1 how much to trust the score: lowered by missing data and by low
   * analysis confidence. Never treat a low-confidence score as fact.
   */
  confidence: number;
  bpm: BpmMatch | null;
  key: KeyMatch | null;
  energyDelta: number | null;
  reasons: string[];
}

const WEIGHTS = { bpm: 0.5, key: 0.35, energy: 0.15 };

/** Score how well `to` would mix out of `from`. */
export function compatibility(from: Track, to: Track): Compatibility {
  const reasons: string[] = [];
  const bpm = bpmCompatibility(from.bpm, to.bpm);
  const key = keyCompatibility(from.key, to.key);
  const energyDelta =
    from.energy !== undefined && to.energy !== undefined ? to.energy - from.energy : null;

  let weighted = 0;
  let weightUsed = 0;
  if (bpm) {
    weighted += bpm.score * WEIGHTS.bpm;
    weightUsed += WEIGHTS.bpm;
    reasons.push(
      `BPM ${from.bpm} → ${to.bpm}: pitch ${bpm.pitchChangePct >= 0 ? '+' : ''}${bpm.pitchChangePct.toFixed(1)}%` +
        (bpm.halfOrDoubleTime ? ' (half/double time)' : ''),
    );
  } else reasons.push('BPM unknown for at least one track');
  if (key) {
    weighted += key.score * WEIGHTS.key;
    weightUsed += WEIGHTS.key;
    reasons.push(`Key ${from.key} → ${to.key}: ${key.relation}`);
  } else reasons.push('Key unknown for at least one track');
  if (energyDelta !== null) {
    const e = Math.max(0, 1 - Math.abs(energyDelta) * 2.5);
    weighted += e * WEIGHTS.energy;
    weightUsed += WEIGHTS.energy;
    reasons.push(
      Math.abs(energyDelta) < 0.01
        ? 'Energy steady'
        : `Energy ${energyDelta > 0 ? 'rises' : 'drops'} by ${Math.abs(energyDelta).toFixed(2)}`,
    );
  }

  const coverage = weightUsed; // weights sum to 1
  const analysis = Math.min(from.analysisConfidence ?? 0.7, to.analysisConfidence ?? 0.7);
  return {
    score: weightUsed > 0 ? weighted / weightUsed : 0,
    confidence: coverage * analysis,
    bpm,
    key,
    energyDelta,
    reasons,
  };
}

/** Flag transitions that are likely to sound bad. */
export function transitionWarnings(c: Compatibility): string[] {
  const w: string[] = [];
  if (c.bpm && Math.abs(c.bpm.pitchChangePct) > 8) w.push('Tempo gap over 8%: beatmatching will sound unnatural');
  if (c.key && c.key.score < 0.3) w.push('Keys likely clash: consider a short cut, echo out or filter transition');
  if (c.energyDelta !== null && Math.abs(c.energyDelta) > 0.4) w.push('Large energy jump');
  if (c.confidence < 0.4) w.push('Low confidence: analysis data is missing or uncertain');
  return w;
}
