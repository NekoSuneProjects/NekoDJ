/**
 * Pure decision logic that keeps an audio renderer in step with the engine.
 * The engine is the source of truth; the renderer only follows it.
 */

export interface RendererDeckState {
  trackId: string | null;
  playing: boolean;
  /** Audio-clock time the current source started (or was last rebased). */
  startTime: number;
  /** Track position at `startTime`. */
  startOffset: number;
  rate: number;
}

export interface EngineDeckView {
  trackId: string | null;
  playing: boolean;
  positionSec: number;
  rate: number;
}

export type SyncCommand =
  | { kind: 'stop' }
  | { kind: 'start'; offset: number; rate: number }
  | { kind: 'rate'; rate: number; offset: number };

export const IDLE_RENDERER: RendererDeckState = { trackId: null, playing: false, startTime: 0, startOffset: 0, rate: 1 };

export function rendererPosition(r: RendererDeckState, now: number): number {
  return r.playing ? r.startOffset + (now - r.startTime) * r.rate : r.startOffset;
}

/**
 * Work out what the renderer must do so it matches the engine.
 * `bufferReady` is false while the track's audio is still decoding.
 * `tolerance` is how far apart (seconds) positions may drift before a resync (e.g. after a seek).
 */
export function planDeckSync(
  r: RendererDeckState,
  e: EngineDeckView,
  now: number,
  bufferReady: boolean,
  tolerance = 0.15,
): SyncCommand[] {
  const shouldPlay = e.playing && e.trackId !== null && bufferReady;
  if (!r.playing) return shouldPlay ? [{ kind: 'start', offset: e.positionSec, rate: e.rate }] : [];
  if (!shouldPlay || r.trackId !== e.trackId) {
    return shouldPlay ? [{ kind: 'stop' }, { kind: 'start', offset: e.positionSec, rate: e.rate }] : [{ kind: 'stop' }];
  }
  const cmds: SyncCommand[] = [];
  if (Math.abs(r.rate - e.rate) > 1e-6) cmds.push({ kind: 'rate', rate: e.rate, offset: rendererPosition(r, now) });
  if (Math.abs(rendererPosition(r, now) - e.positionSec) > tolerance) {
    return [{ kind: 'stop' }, { kind: 'start', offset: e.positionSec, rate: e.rate }];
  }
  return cmds;
}

/** Apply a command to the renderer's bookkeeping (the caller also applies it to real audio nodes). */
export function applySync(r: RendererDeckState, cmd: SyncCommand, now: number, trackId: string | null): RendererDeckState {
  switch (cmd.kind) {
    case 'stop':
      return { ...r, playing: false, startOffset: rendererPosition(r, now), startTime: now };
    case 'start':
      return { trackId, playing: true, startTime: now, startOffset: cmd.offset, rate: cmd.rate };
    case 'rate':
      return { ...r, startTime: now, startOffset: cmd.offset, rate: cmd.rate };
  }
}
