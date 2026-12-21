import { ActionGateway, type DjContext } from './actions/gateway.ts';
import { PermissionPolicy } from './actions/permissions.ts';
import { AfkController, type AfkConfig } from './ai/afk.ts';
import { HeuristicPlanner, type AiPlanner } from './ai/planner.ts';
import { AutoDj, type AutoDjOptions } from './autodj/autodj.ts';
import { MusicLibrary } from './core/library.ts';
import { TrackQueue } from './core/queue.ts';
import type { Track } from './core/types.ts';
import { DjEngine } from './engine/engine.ts';

export interface SessionOptions {
  tracks?: Track[];
  autodj?: Partial<AutoDjOptions>;
  afk?: Partial<AfkConfig>;
  planner?: AiPlanner;
  now?: () => number;
}

/** Wires the subsystems together. `tick` is the control-rate scheduler step (e.g. every 50 ms). */
export class DjSession {
  readonly engine = new DjEngine();
  readonly library: MusicLibrary;
  readonly queue = new TrackQueue();
  readonly policy = new PermissionPolicy();
  readonly ctx: DjContext;
  readonly gateway: ActionGateway;
  readonly autodj: AutoDj;
  readonly afk: AfkController;

  constructor(opts: SessionOptions = {}) {
    this.library = new MusicLibrary(opts.tracks);
    this.ctx = { engine: this.engine, library: this.library, queue: this.queue };
    this.gateway = new ActionGateway(this.ctx, this.policy, opts.now ? { now: opts.now } : {});
    this.autodj = new AutoDj(this.ctx, this.gateway, opts.autodj);
    this.afk = new AfkController(
      { ctx: this.ctx, gateway: this.gateway, policy: this.policy, autodj: this.autodj, planner: opts.planner ?? new HeuristicPlanner() },
      opts.afk,
    );
  }

  tick(dtSec: number): void {
    this.engine.advance(dtSec);
    this.autodj.tick(dtSec);
    this.afk.tick(dtSec);
  }
}
