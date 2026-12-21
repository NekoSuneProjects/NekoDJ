import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DjSession } from '../src/session.ts';
import { run, track } from './helpers.ts';

function session(n = 3, over = {}) {
  const tracks = Array.from({ length: n }, (_, i) => track(`t${i + 1}`, { durationSec: 30, ...over }));
  const s = new DjSession({ tracks, autodj: { transitionSec: 5 } });
  for (const t of tracks) s.queue.add(t.id);
  return s;
}

test('plays the queue continuously with crossfades', async () => {
  const s = session(3);
  s.autodj.start();
  let silentTicks = 0;
  for (let t = 0; t < 80; t += 0.5) {
    s.tick(0.5);
    if (!['A', 'B'].some((d) => s.engine.isAudible(d as 'A'))) silentTicks++;
  }
  assert.deepEqual(s.engine.snapshot().history.map((t) => t.id), ['t1', 't2', 't3']);
  assert.equal(silentTicks, 0, 'no gap between tracks');
  assert.ok(s.autodj.log().some((e) => e.kind === 'transition'));
});

test('completes a transition: crossfader on the new side, old deck paused', async () => {
  const s = session(2);
  s.autodj.start();
  await run(s, 35);
  assert.equal(s.autodj.liveDeck, 'B');
  assert.equal(s.engine.deck('A').playing, false);
  assert.equal(s.engine.snapshot().mixer.crossfader, 1);
});

test('skips unavailable tracks and keeps playing', async () => {
  const s = session(3);
  s.library.setAvailability('t2', false);
  s.autodj.start();
  await run(s, 60);
  assert.deepEqual(s.engine.snapshot().history.map((t) => t.id), ['t1', 't3']);
  assert.ok(s.autodj.log().some((e) => e.kind === 'skipped' && e.message.includes('t2')));
});

test('beatmatches the incoming track within the pitch limit', async () => {
  const s = new DjSession({
    tracks: [track('a', { bpm: 124, durationSec: 20 }), track('b', { bpm: 120, durationSec: 20 })],
    autodj: { transitionSec: 5 },
  });
  s.queue.add('a'); s.queue.add('b');
  s.autodj.start();
  await run(s, 16);
  assert.ok(Math.abs((s.engine.deck('B').tempoBpm ?? 0) - 124) < 1e-9);
});

test('does not beatmatch beyond the pitch limit', async () => {
  const s = new DjSession({
    tracks: [track('a', { bpm: 124, durationSec: 20 }), track('b', { bpm: 100, durationSec: 20 })],
    autodj: { transitionSec: 5 },
  });
  s.queue.add('a'); s.queue.add('b');
  s.autodj.start();
  await run(s, 16);
  assert.equal(s.engine.deck('B').tempoBpm, null);
});

test('takes over a deck that is already playing without interrupting it', () => {
  const s = session(2);
  s.gateway.submit('user', { type: 'loadTrack', deck: 'B', trackId: 't1' });
  s.gateway.submit('user', { type: 'play', deck: 'B' });
  s.queue.remove('t1');
  s.engine.advance(3);
  s.autodj.start();
  s.tick(0.5);
  assert.equal(s.autodj.liveDeck, 'B');
  assert.equal(s.engine.deck('B').playing, true);
  assert.ok(s.engine.deck('B').positionSec > 3);
});

test('stop leaves playback running', () => {
  const s = session(1);
  s.autodj.start();
  s.tick(0.5);
  s.autodj.stop();
  s.tick(0.5);
  assert.equal(s.engine.deck('A').playing, true);
});

test('goes idle when nothing is left', async () => {
  const s = session(1);
  s.autodj.start();
  await run(s, 40);
  assert.ok(s.autodj.log().some((e) => e.kind === 'idle'));
  assert.equal(s.autodj.liveDeck, null);
});

test('crossfade starts from the current crossfader position', async () => {
  const s = session(2);
  s.gateway.submit('user', { type: 'loadTrack', deck: 'A', trackId: 't1' });
  s.gateway.submit('user', { type: 'play', deck: 'A' });
  s.queue.remove('t1');
  s.gateway.submit('user', { type: 'setCrossfader', value: 0 });
  s.autodj.start();
  const seen: number[] = [];
  for (let t = 0; t < 32; t += 0.5) {
    s.tick(0.5);
    seen.push(s.engine.mixerState().crossfader);
  }
  assert.ok(seen.every((v) => v >= 0), 'never jumps back to the A side');
  assert.equal(seen.at(-1), 1);
});
