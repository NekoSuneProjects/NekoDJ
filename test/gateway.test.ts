import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DjSession } from '../src/session.ts';
import type { Recommendation } from '../src/actions/actions.ts';
import { track } from './helpers.ts';

test('AI has no permissions by default', () => {
  const s = new DjSession({ tracks: [track('t1')] });
  const r = s.gateway.submit('ai', { type: 'loadTrack', deck: 'A', trackId: 't1' });
  assert.equal(r.ok, false);
  assert.equal(s.engine.deck('A').track, null);
  assert.equal(s.gateway.history().at(-1)!.status, 'denied');
});

test('granted permissions are scoped per action type', () => {
  const s = new DjSession({ tracks: [track('t1')] });
  s.policy.grant('ai', 'queue.edit');
  assert.equal(s.gateway.submit('ai', { type: 'queueAdd', trackId: 't1' }).ok, true);
  assert.equal(s.gateway.submit('ai', { type: 'setCrossfader', value: 0 }).ok, false);
});

test('validation rejects unknown tracks, unavailable tracks, bad decks and live decks', () => {
  const s = new DjSession({ tracks: [track('t1'), track('t2', { available: false })] });
  assert.match((s.gateway.submit('user', { type: 'loadTrack', deck: 'A', trackId: 'nope' }) as { error: string }).error, /not in the library/);
  assert.match((s.gateway.submit('user', { type: 'loadTrack', deck: 'A', trackId: 't2' }) as { error: string }).error, /unavailable/);
  assert.match((s.gateway.submit('user', { type: 'play', deck: 'Z' as 'A' }) as { error: string }).error, /Unknown deck/);
  s.gateway.submit('user', { type: 'loadTrack', deck: 'A', trackId: 't1' });
  s.gateway.submit('user', { type: 'play', deck: 'A' });
  assert.match((s.gateway.submit('user', { type: 'loadTrack', deck: 'A', trackId: 't1' }) as { error: string }).error, /playing/);
});

test('engine range errors are reported as failed, not thrown', () => {
  const s = new DjSession();
  const r = s.gateway.submit('user', { type: 'setCrossfader', value: 5 });
  assert.equal(r.ok, false);
  assert.equal(s.gateway.history().at(-1)!.status, 'failed');
});

test('recommendations change nothing until accepted, then run as the user', () => {
  const s = new DjSession({ tracks: [track('t1')] });
  const rec: Recommendation = {
    id: 'r1', summary: 'Prepare deck B', rationale: ['same key'], confidence: 0.7,
    actions: [{ type: 'loadTrack', deck: 'B', trackId: 't1' }],
  };
  assert.equal(s.engine.deck('B').track, null);
  assert.equal(s.gateway.accept(rec).ok, true);
  assert.equal(s.engine.deck('B').track!.id, 't1');
  assert.equal(s.gateway.history().at(-1)!.actor, 'user');
});
