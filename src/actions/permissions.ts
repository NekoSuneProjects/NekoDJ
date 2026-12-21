/** Who is asking the engine to do something. */
export type Actor = 'user' | 'autodj' | 'ai';

export const PERMISSIONS = [
  'deck.load',
  'deck.transport',
  'deck.cue',
  'deck.tempo',
  'mixer.levels',
  'mixer.eq',
  'mixer.crossfader',
  'queue.edit',
  'playlist.edit',
  'broadcast.control',
  'microphone.control',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Permissions that are never granted to automation by default and must be opted into. */
export const SENSITIVE_PERMISSIONS: ReadonlySet<Permission> = new Set([
  'playlist.edit',
  'broadcast.control',
  'microphone.control',
]);

const DEFAULTS: Record<Actor, Permission[]> = {
  user: [...PERMISSIONS],
  autodj: ['deck.load', 'deck.transport', 'deck.cue', 'deck.tempo', 'mixer.levels', 'mixer.eq', 'mixer.crossfader', 'queue.edit'],
  // The AI starts with nothing. Features such as AFK mode grant what they need, explicitly.
  ai: [],
};

export class PermissionPolicy {
  private readonly grants = new Map<Actor, Set<Permission>>();

  constructor() {
    for (const actor of Object.keys(DEFAULTS) as Actor[]) {
      this.grants.set(actor, new Set(DEFAULTS[actor]));
    }
  }

  has(actor: Actor, permission: Permission): boolean {
    return this.grants.get(actor)?.has(permission) ?? false;
  }

  grant(actor: Actor, ...permissions: Permission[]): void {
    const set = this.grants.get(actor)!;
    for (const p of permissions) set.add(p);
  }

  revoke(actor: Actor, ...permissions: Permission[]): void {
    const set = this.grants.get(actor)!;
    for (const p of permissions) set.delete(p);
  }

  revokeAll(actor: Actor): void {
    this.grants.get(actor)!.clear();
  }

  list(actor: Actor): Permission[] {
    return [...(this.grants.get(actor) ?? [])];
  }
}
