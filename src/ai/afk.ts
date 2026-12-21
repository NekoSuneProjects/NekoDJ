import type { ActionGateway, DjContext } from '../actions/gateway.ts';
import type { Permission, PermissionPolicy } from '../actions/permissions.ts';
import type { AutoDj, NextTrackSelector } from '../autodj/autodj.ts';
import type { Track } from '../core/types.ts';
import { rankCandidates, type AiPlanner, type PlannerPick } from './planner.ts';

export interface AfkConfig {
  /** How long the AI may run unattended before handing back to plain AutoDJ. */
  durationSec: number;
  /** Empty = any provider. */
  allowedProviders: string[];
  /** Empty = any genre. Matching is case-insensitive. */
  allowedGenres: string[];
  bpmRange: [number, number] | null;
  energyRange: [number, number] | null;
  maxTransitionSec: number;
  allowExplicit: boolean;
  /** Stored now; enforced once the microphone subsystem exists. */
  allowMicAnnouncements: boolean;
  /** Stored now; enforced once playlist editing exists. */
  allowPlaylistChanges: boolean;
  /** Stored now; enforced once the broadcast subsystem exists. */
  allowBroadcastChanges: boolean;
  takeoverHotkey: string;
  /** How many AI-picked tracks to keep queued ahead. */
  lookahead: number;
  plannerTimeoutMs: number;
  /** Consecutive planner failures before falling back to AutoDJ. */
  maxConsecutiveFailures: number;
  /** Don't repeat any of the last N played tracks. */
  noRepeatWindow: number;
}

export const DEFAULT_AFK_CONFIG: AfkConfig = {
  durationSec: 60 * 60,
  allowedProviders: [],
  allowedGenres: [],
  bpmRange: null,
  energyRange: null,
  maxTransitionSec: 16,
  allowExplicit: false,
  allowMicAnnouncements: false,
  allowPlaylistChanges: false,
  allowBroadcastChanges: false,
  takeoverHotkey: 'Ctrl+Shift+T',
  lookahead: 2,
  plannerTimeoutMs: 10_000,
  maxConsecutiveFailures: 3,
  noRepeatWindow: 20,
};

/**
 * off      – AFK mode not running
 * active   – AI curates, AutoDJ mixes
 * fallback – AI failed; plain AutoDJ continues with rule-based picks
 * expired  – AFK duration ended; plain AutoDJ continues
 * stopped  – emergency stop; AI locked out, AutoDJ keeps the music going
 */
export type AfkStatus = 'off' | 'active' | 'fallback' | 'expired' | 'stopped';

export interface AfkLogEntry {
  elapsedSec: number;
  kind: 'enabled' | 'pick' | 'rejected' | 'failure' | 'fallback' | 'expired' | 'emergency-stop' | 'takeover' | 'info';
  message: string;
}

export interface AfkDeps {
  ctx: DjContext;
  gateway: ActionGateway;
  policy: PermissionPolicy;
  autodj: AutoDj;
  planner: AiPlanner;
}

/** Permissions AFK mode gives the AI. The AI curates the queue; AutoDJ performs the mix. */
const AFK_AI_PERMISSIONS: Permission[] = ['queue.edit'];

export class AfkController {
  readonly config: AfkConfig;
  private readonly deps: AfkDeps;
  private state: AfkStatus = 'off';
  private elapsed = 0;
  private failures = 0;
  private pending: AbortController | null = null;
  private savedAiPermissions: Permission[] = [];
  private savedTransitionSec = 0;
  private readonly entries: AfkLogEntry[] = [];

  constructor(deps: AfkDeps, config: Partial<AfkConfig> = {}) {
    this.deps = deps;
    this.config = { ...DEFAULT_AFK_CONFIG, ...config };
  }

  get status(): AfkStatus {
    return this.state;
  }

  log(): readonly AfkLogEntry[] {
    return this.entries;
  }

  enable(): void {
    if (this.state === 'active') return;
    const { policy, autodj } = this.deps;
    this.elapsed = 0;
    this.failures = 0;
    this.savedAiPermissions = policy.list('ai');
    policy.grant('ai', ...AFK_AI_PERMISSIONS);
    this.savedTransitionSec = autodj.options.transitionSec;
    autodj.options.transitionSec = Math.min(autodj.options.transitionSec, this.config.maxTransitionSec);
    // Rule-based picks within the AFK limits, used whenever the AI hasn't queued anything yet.
    autodj.setSelector(this.fallbackSelector());
    autodj.start();
    this.state = 'active';
    this.record('enabled', `AFK mode on for ${Math.round(this.config.durationSec / 60)} min using planner "${this.deps.planner.name}"`);
  }

  /** Immediately lock the AI out. Music keeps playing on plain AutoDJ. */
  emergencyStop(): void {
    if (this.state === 'off') return;
    this.abortPending();
    this.deps.policy.revokeAll('ai');
    this.state = 'stopped';
    this.record('emergency-stop', 'Emergency stop: AI permissions revoked, AutoDJ keeps playback running');
  }

  /** The user takes over: AI and AutoDJ both stop; playback is left untouched. */
  manualTakeover(): void {
    if (this.state === 'off') return;
    this.exitAi('takeover', 'Manual takeover: AI and AutoDJ stopped, decks left as they are');
    this.deps.autodj.stop();
    this.deps.autodj.options.transitionSec = this.savedTransitionSec;
    this.state = 'off';
  }

  /** Returns true if the key was the takeover hotkey. */
  handleHotkey(key: string): boolean {
    if (key.toLowerCase() !== this.config.takeoverHotkey.toLowerCase()) return false;
    this.manualTakeover();
    return true;
  }

  /** Call every scheduler tick, after engine.advance and autodj.tick. Never blocks. */
  tick(dtSec: number): void {
    if (this.state !== 'active') return;
    this.elapsed += dtSec;
    if (this.elapsed >= this.config.durationSec) {
      this.exitAi('expired', 'AFK duration reached: handing over to AutoDJ');
      this.state = 'expired';
      return;
    }
    if (!this.pending && this.deps.ctx.queue.length < this.config.lookahead) {
      this.requestPick();
    }
  }

  /** Tracks the AFK settings allow right now. */
  candidates(): Track[] {
    const { ctx } = this.deps;
    const c = this.config;
    const snap = ctx.engine.snapshot();
    const exclude = new Set<string>([
      ...ctx.queue.list(),
      ...snap.history.slice(-c.noRepeatWindow).map((t) => t.id),
      ...Object.values(snap.decks).flatMap((d) => (d.track ? [d.track.id] : [])),
    ]);
    const genres = c.allowedGenres.map((g) => g.toLowerCase());
    return ctx.library.all().filter((t) => {
      if (exclude.has(t.id) || t.available === false) return false;
      if (c.allowedProviders.length && !c.allowedProviders.includes(t.source)) return false;
      if (genres.length && !genres.includes((t.genre ?? '').toLowerCase())) return false;
      if (!c.allowExplicit && t.explicit) return false;
      if (c.bpmRange && (t.bpm === undefined || t.bpm < c.bpmRange[0] || t.bpm > c.bpmRange[1])) return false;
      if (c.energyRange && (t.energy === undefined || t.energy < c.energyRange[0] || t.energy > c.energyRange[1])) return false;
      return true;
    });
  }

  private mixingFrom(): Track | null {
    const { ctx, autodj } = this.deps;
    const lastQueued = ctx.queue.list().at(-1);
    if (lastQueued) return ctx.library.get(lastQueued) ?? null;
    const live = autodj.liveDeck;
    return live ? ctx.engine.deck(live).track : null;
  }

  private fallbackSelector(): NextTrackSelector {
    return (_ctx, current) => rankCandidates(current, this.candidates())[0]?.track.id ?? null;
  }

  private requestPick(): void {
    const candidates = this.candidates();
    if (candidates.length === 0) {
      this.record('info', 'No tracks match the AFK limits');
      return;
    }
    const abort = new AbortController();
    this.pending = abort;
    const timer = setTimeout(() => abort.abort(new Error('planner timed out')), this.config.plannerTimeoutMs);
    const timeout = new Promise<never>((_, reject) =>
      abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true }),
    );
    const ctx = { snapshot: this.deps.ctx.engine.snapshot(), mixingFrom: this.mixingFrom(), candidates };

    Promise.race([this.deps.planner.chooseNextTrack(ctx, abort.signal), timeout])
      .then(
        (pick) => this.onPick(abort, candidates, pick),
        (err: unknown) => this.onFailure(abort, err instanceof Error ? err.message : String(err)),
      )
      .finally(() => {
        clearTimeout(timer);
        if (this.pending === abort) this.pending = null;
      });
  }

  private onPick(abort: AbortController, candidates: Track[], pick: PlannerPick | null): void {
    if (this.pending !== abort || this.state !== 'active') return; // stale or AI already locked out
    if (!pick) {
      this.record('info', 'Planner had no suggestion; AutoDJ rules will choose');
      return;
    }
    if (!candidates.some((t) => t.id === pick.trackId)) {
      this.onFailure(abort, `planner picked "${pick.trackId}", which is outside the allowed tracks`);
      return;
    }
    const r = this.deps.gateway.submit('ai', { type: 'queueAdd', trackId: pick.trackId }, pick.rationale);
    if (!r.ok) {
      this.onFailure(abort, r.error);
      return;
    }
    this.failures = 0;
    const title = this.deps.ctx.library.get(pick.trackId)?.title ?? pick.trackId;
    this.record('pick', `Queued "${title}" (confidence ${(pick.confidence * 100).toFixed(0)}%): ${pick.rationale}`);
  }

  private onFailure(abort: AbortController, message: string): void {
    if (this.pending !== abort || this.state !== 'active') return;
    this.failures++;
    this.record('failure', `Planner failure ${this.failures}/${this.config.maxConsecutiveFailures}: ${message}`);
    if (this.failures >= this.config.maxConsecutiveFailures) {
      this.exitAi('fallback', 'AI unavailable: handing over to AutoDJ');
      this.state = 'fallback';
    }
  }

  private exitAi(kind: AfkLogEntry['kind'], message: string): void {
    this.abortPending();
    const { policy } = this.deps;
    policy.revokeAll('ai');
    policy.grant('ai', ...this.savedAiPermissions);
    this.record(kind, message);
  }

  private abortPending(): void {
    this.pending?.abort(new Error('cancelled'));
    this.pending = null;
  }

  private record(kind: AfkLogEntry['kind'], message: string): void {
    const last = this.entries.at(-1);
    if (kind === 'info' && last?.kind === kind && last.message === message) return; // don't spam repeats
    this.entries.push({ elapsedSec: this.elapsed, kind, message });
    if (this.entries.length > 1000) this.entries.shift();
  }
}
