import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySync, IDLE_RENDERER, planDeckSync, rendererPosition } from '../src/audio/sync.ts';

const deck = (o: Partial<{ trackId: string | null; playing: boolean; positionSec: number; rate: number }> = {}) =>
  ({ trackId: 't1', playing: true, positionSec: 10, rate: 1, ...o });

test('starts when engine plays and buffer is ready', () => {
  assert.deepEqual(planDeckSync(IDLE_RENDERER, deck(), 0, true), [{ kind: 'start', offset: 10, rate: 1 }]);
  assert.deepEqual(planDeckSync(IDLE_RENDERER, deck(), 0, false), [], 'waits for decoding');
});

test('stops when engine pauses', () => {
  const r = applySync(IDLE_RENDERER, { kind: 'start', offset: 10, rate: 1 }, 0, 't1');
  assert.deepEqual(planDeckSync(r, deck({ playing: false }), 1, true), [{ kind: 'stop' }]);
});

test('restarts on track change', () => {
  const r = applySync(IDLE_RENDERER, { kind: 'start', offset: 0, rate: 1 }, 0, 't1');
  assert.deepEqual(planDeckSync(r, deck({ trackId: 't2', positionSec: 0 }), 1, true).map((c) => c.kind), ['stop', 'start']);
});

test('stays put while in sync, resyncs after a seek', () => {
  const r = applySync(IDLE_RENDERER, { kind: 'start', offset: 10, rate: 1 }, 100, 't1');
  assert.deepEqual(planDeckSync(r, deck({ positionSec: 12.05 }), 102, true), []);
  assert.deepEqual(planDeckSync(r, deck({ positionSec: 60 }), 102, true), [
    { kind: 'stop' },
    { kind: 'start', offset: 60, rate: 1 },
  ]);
});

test('tempo changes rebase the position instead of jumping', () => {
  let r = applySync(IDLE_RENDERER, { kind: 'start', offset: 0, rate: 1 }, 0, 't1');
  const cmds = planDeckSync(r, deck({ positionSec: 4, rate: 1.05 }), 4, true);
  assert.deepEqual(cmds, [{ kind: 'rate', rate: 1.05, offset: 4 }]);
  r = applySync(r, cmds[0]!, 4, 't1');
  assert.ok(Math.abs(rendererPosition(r, 6) - 6.1) < 1e-9);
});
