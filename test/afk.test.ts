import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DjSession } from '../src/session.ts';
import type { AiPlanner } from '../src/ai/planner.ts';
import type { AfkConfig } from '../src/ai/afk.ts';
import { flush, run, track } from './helpers.ts';

const LIB = [
  track('h1', { genre: 'House', bpm: 124 }),
  track('h2', { genre: 'House', bpm: 125, key: '9A' }),
  track('h3', { genre: 'House', bpm: 126, explicit: true }),
  track('t1', { genre: 'Techno', bpm: 132 }),
  track('d1', { genre: 'DnB', bpm: 174 }),
  track('x1', { genre: 'House', bpm: 124, source: 'other-provider' }),
];

function session(planner?: AiPlanner, afk: Partial<AfkConfig> = {}) {
  return new DjSession({ tracks: LIB, planner, autodj: { transitionSec: 5 }, afk: { plannerTimeoutMs: 50, ...afk } });
}

const failing: AiPlanner = { name: 'broken', chooseNextTrack: async () => { throw new Error('model offline'); } };

test('AFK grants the AI only queue editing, and only while active', () => {
  const s = session();
  s.afk.enable();
  assert.deepEqual(s.policy.list('ai'), ['queue.edit']);
  s.afk.manualTakeover();
  assert.deepEqual(s.policy.list('ai'), []);
});

test('candidates respect provider, genre, BPM, explicit and repeat settings', () => {
  const s = session(undefined, { allowedGenres: ['house'], allowedProviders: ['local'], bpmRange: [120, 130] });
  assert.deepEqual(s.afk.candidates().map((t) => t.id).sort(), ['h1', 'h2']);
  s.queue.add('h1');
  assert.deepEqual(s.afk.candidates().map((t) => t.id), ['h2']);
});

test('AI keeps music playing from an empty queue', async () => {
  const s = session(undefined, { allowedGenres: ['house'] });
  s.afk.enable();
  await run(s, 150);
  const played = s.engine.snapshot().history.map((t) => t.id);
  assert.ok(played.length >= 2, `played ${played.join(',')}`);
  assert.ok(played.every((id) => ['h1', 'h2', 'x1'].includes(id)), `played ${played.join(',')}`);
  assert.ok(s.afk.log().some((e) => e.kind === 'pick'));
  assert.ok(s.gateway.history({ actor: 'ai' }).every((e) => e.action.type === 'queueAdd'));
});

test('a pick outside the allowed tracks is rejected', async () => {
  const rogue: AiPlanner = { name: 'rogue', chooseNextTrack: async () => ({ trackId: 'd1', rationale: 'fast!', confidence: 0.9 }) };
  const s = session(rogue, { allowedGenres: ['house'] });
  s.afk.enable();
  s.tick(0.5);
  await flush();
  assert.equal(s.queue.has('d1'), false);
  assert.ok(s.afk.log().some((e) => e.kind === 'failure' && e.message.includes('outside')));
});

test('repeated AI failure falls back to AutoDJ without stopping the music', async () => {
  const s = session(failing, { maxConsecutiveFailures: 3 });
  s.afk.enable();
  await run(s, 10);
  assert.equal(s.afk.status, 'fallback');
  assert.deepEqual(s.policy.list('ai'), []);
  assert.equal(s.autodj.isEnabled, true);
  assert.ok(s.engine.isAudible('A') || s.engine.isAudible('B'));
});

test('a planner that hangs times out and counts as a failure', async () => {
  const hang: AiPlanner = { name: 'hang', chooseNextTrack: () => new Promise(() => {}) };
  const s = session(hang, { plannerTimeoutMs: 10, maxConsecutiveFailures: 1 });
  s.afk.enable();
  s.tick(0.5);
  await flush(30);
  assert.equal(s.afk.status, 'fallback');
});

test('emergency stop locks the AI out, ignores late results, keeps playback', async () => {
  let release!: () => void;
  const slow: AiPlanner = {
    name: 'slow',
    chooseNextTrack: () => new Promise((r) => { release = () => r({ trackId: 'h2', rationale: '', confidence: 1 }); }),
  };
  const s = session(slow, { plannerTimeoutMs: 10_000 });
  s.afk.enable();
  s.tick(0.5);
  s.afk.emergencyStop();
  release();
  await flush();
  assert.equal(s.afk.status, 'stopped');
  assert.deepEqual(s.policy.list('ai'), []);
  assert.equal(s.queue.has('h2'), false);
  assert.equal(s.gateway.submit('ai', { type: 'queueAdd', trackId: 'h2' }).ok, false);
  assert.equal(s.autodj.isEnabled, true);
  assert.ok(s.engine.isAudible('A'));
});

test('AFK duration expiry hands over to AutoDJ', async () => {
  const s = session(undefined, { durationSec: 5 });
  s.afk.enable();
  await run(s, 6);
  assert.equal(s.afk.status, 'expired');
  assert.equal(s.autodj.isEnabled, true);
  assert.deepEqual(s.policy.list('ai'), []);
});

test('takeover hotkey stops automation but not the music', async () => {
  const s = session(undefined, { takeoverHotkey: 'F12' });
  s.afk.enable();
  await run(s, 2);
  assert.equal(s.afk.handleHotkey('a'), false);
  assert.equal(s.afk.handleHotkey('f12'), true);
  assert.equal(s.afk.status, 'off');
  assert.equal(s.autodj.isEnabled, false);
  assert.ok(s.engine.deck('A').playing);
});

test('max transition setting caps the AutoDJ crossfade while active', () => {
  const s = session(undefined, { maxTransitionSec: 3 });
  s.afk.enable();
  assert.equal(s.autodj.options.transitionSec, 3);
  s.afk.manualTakeover();
  assert.equal(s.autodj.options.transitionSec, 5);
});
