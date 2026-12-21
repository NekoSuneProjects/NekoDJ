import { compatibility } from '../analysis/compatibility.ts';
import type { EngineSnapshot } from '../engine/engine.ts';
import type { Track } from '../core/types.ts';

/** What a planner is allowed to see. Read-only copies, never live engine objects. */
export interface PlannerContext {
  snapshot: EngineSnapshot;
  /** The track the next pick should mix out of (last queued or currently live). */
  mixingFrom: Track | null;
  /** Tracks the user's AFK settings allow. The pick must be one of these. */
  candidates: Track[];
}

export interface PlannerPick {
  trackId: string;
  rationale: string;
  /** 0..1 */
  confidence: number;
}

/**
 * Backend-independent AI planner. Implementations can wrap a local model,
 * a remote API, or plain heuristics. They run asynchronously, off the audio path.
 */
export interface AiPlanner {
  readonly name: string;
  chooseNextTrack(ctx: PlannerContext, signal: AbortSignal): Promise<PlannerPick | null>;
}

/** Rank candidates by mix compatibility with `from`. */
export function rankCandidates(from: Track | null, candidates: Track[]): { track: Track; score: number; reasons: string[]; confidence: number }[] {
  return candidates
    .map((track) => {
      if (!from) return { track, score: 0.5, reasons: ['nothing playing yet'], confidence: 0.5 };
      const c = compatibility(from, track);
      return { track, score: c.score, reasons: c.reasons, confidence: c.confidence };
    })
    .sort((a, b) => b.score - a.score || a.track.id.localeCompare(b.track.id));
}

/** Local, offline planner. Always available, needs no model or network. */
export class HeuristicPlanner implements AiPlanner {
  readonly name = 'heuristic';

  async chooseNextTrack(ctx: PlannerContext): Promise<PlannerPick | null> {
    const best = rankCandidates(ctx.mixingFrom, ctx.candidates)[0];
    if (!best) return null;
    return {
      trackId: best.track.id,
      rationale: best.reasons.join('; '),
      confidence: best.confidence,
    };
  }
}
