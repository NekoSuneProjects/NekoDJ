import type { MusicLibrary } from '../core/library.ts';
import type { TrackQueue } from '../core/queue.ts';
import { isDeckId } from '../core/types.ts';
import type { DjEngine } from '../engine/engine.ts';
import { describeAction, requiredPermission, type DjAction, type Recommendation } from './actions.ts';
import type { Actor, PermissionPolicy } from './permissions.ts';

export interface DjContext {
  engine: DjEngine;
  library: MusicLibrary;
  queue: TrackQueue;
}

export type ActionResult = { ok: true } | { ok: false; error: string };

export interface ActionLogEntry {
  seq: number;
  at: number;
  actor: Actor;
  action: DjAction;
  description: string;
  reason?: string;
  status: 'applied' | 'denied' | 'invalid' | 'failed';
  error?: string;
}

/**
 * The only path from automation/UI into the engine:
 * permission check → validation → apply → audit log.
 */
export class ActionGateway {
  private readonly log: ActionLogEntry[] = [];
  private seq = 0;
  private readonly ctx: DjContext;
  private readonly policy: PermissionPolicy;
  private readonly now: () => number;
  private readonly maxLog: number;

  constructor(ctx: DjContext, policy: PermissionPolicy, opts: { now?: () => number; maxLog?: number } = {}) {
    this.ctx = ctx;
    this.policy = policy;
    this.now = opts.now ?? Date.now;
    this.maxLog = opts.maxLog ?? 5000;
  }

  submit(actor: Actor, action: DjAction, reason?: string): ActionResult {
    const permission = requiredPermission(action);
    if (!this.policy.has(actor, permission)) {
      return this.record(actor, action, reason, 'denied', `${actor} lacks permission ${permission}`);
    }
    const invalid = this.validate(action);
    if (invalid) return this.record(actor, action, reason, 'invalid', invalid);
    try {
      this.apply(action);
    } catch (e) {
      return this.record(actor, action, reason, 'failed', e instanceof Error ? e.message : String(e));
    }
    return this.record(actor, action, reason, 'applied');
  }

  /** Apply a recommendation on the user's behalf. Stops at the first failing action. */
  accept(rec: Recommendation): ActionResult {
    for (const a of rec.actions) {
      const r = this.submit('user', a, `accepted recommendation: ${rec.summary}`);
      if (!r.ok) return r;
    }
    return { ok: true };
  }

  history(filter?: { actor?: Actor }): ActionLogEntry[] {
    return this.log.filter((e) => !filter?.actor || e.actor === filter.actor);
  }

  private validate(a: DjAction): string | null {
    const { engine, library } = this.ctx;
    if ('deck' in a && !isDeckId(a.deck)) return `Unknown deck ${String(a.deck)}`;
    switch (a.type) {
      case 'loadTrack':
        if (!library.get(a.trackId)) return `Track ${a.trackId} is not in the library`;
        if (!library.isPlayable(a.trackId)) return `Track ${a.trackId} is unavailable`;
        if (engine.deck(a.deck).playing) return `Deck ${a.deck} is playing`;
        return null;
      case 'play':
        return engine.deck(a.deck).track ? null : `Deck ${a.deck} is empty`;
      case 'queueAdd':
        if (!library.get(a.trackId)) return `Track ${a.trackId} is not in the library`;
        return null;
      default:
        return null; // remaining range checks are enforced by the engine
    }
  }

  private apply(a: DjAction): void {
    const { engine, library, queue } = this.ctx;
    switch (a.type) {
      case 'loadTrack':
        return engine.loadTrack(a.deck, library.get(a.trackId)!);
      case 'play':
        return engine.play(a.deck);
      case 'pause':
        return engine.pause(a.deck);
      case 'seek':
        return engine.seek(a.deck, a.positionSec);
      case 'addCue':
        return engine.addCue(a.deck, a.cue);
      case 'setTempo':
        return engine.setTempo(a.deck, a.bpm);
      case 'setGain':
        return engine.setGain(a.deck, a.gain);
      case 'setEq':
        return engine.setEq(a.deck, a.band, a.db);
      case 'setCrossfaderSide':
        return engine.setCrossfaderSide(a.deck, a.side);
      case 'setCrossfader':
        return engine.setCrossfader(a.value);
      case 'queueAdd':
        return queue.add(a.trackId, a.position);
      case 'queueRemove':
        if (!queue.remove(a.trackId)) throw new Error(`Track ${a.trackId} is not queued`);
        return;
    }
  }

  private record(
    actor: Actor,
    action: DjAction,
    reason: string | undefined,
    status: ActionLogEntry['status'],
    error?: string,
  ): ActionResult {
    const entry: ActionLogEntry = {
      seq: ++this.seq,
      at: this.now(),
      actor,
      action,
      description: describeAction(action),
      status,
      ...(reason !== undefined && { reason }),
      ...(error !== undefined && { error }),
    };
    this.log.push(entry);
    if (this.log.length > this.maxLog) this.log.splice(0, this.log.length - this.maxLog);
    return status === 'applied' ? { ok: true } : { ok: false, error: error ?? status };
  }
}
