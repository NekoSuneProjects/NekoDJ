import type { Track } from '../src/core/types.ts';

export function track(id: string, over: Partial<Track> = {}): Track {
  return { id, title: `Track ${id}`, artist: 'Test', durationSec: 60, source: 'local', bpm: 124, key: '8A', energy: 0.6, ...over };
}

/** Let pending promise callbacks and zero-delay timers run. */
export function flush(ms = 0): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Simulate `seconds` of a session, letting async AI work settle between ticks. */
export async function run(s: { tick(dt: number): void }, seconds: number, dt = 0.5): Promise<void> {
  for (let t = 0; t < seconds; t += dt) {
    s.tick(dt);
    await flush();
  }
}
