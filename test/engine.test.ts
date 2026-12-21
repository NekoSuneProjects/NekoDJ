import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DjEngine } from '../src/engine/engine.ts';
import { track } from './helpers.ts';

test('four decks exist and start empty', () => {
  const e = new DjEngine();
  for (const id of ['A', 'B', 'C', 'D'] as const) {
    assert.equal(e.deck(id).track, null);
    assert.equal(e.deck(id).playing, false);
  }
});

test('advance moves position by playback rate and ends the track', () => {
  const e = new DjEngine();
  const ended: string[] = [];
  e.on('trackEnded', (ev) => ended.push(ev.deck));
  e.loadTrack('A', track('t1', { durationSec: 10, bpm: 100 }));
  e.setTempo('A', 110);
  e.play('A');
  e.advance(5);
  assert.ok(Math.abs(e.deck('A').positionSec - 5.5) < 1e-9);
  e.advance(5);
  assert.equal(e.deck('A').playing, false);
  assert.deepEqual(ended, ['A']);
});

test('cannot load onto a playing deck', () => {
  const e = new DjEngine();
  e.loadTrack('A', track('t1'));
  e.play('A');
  assert.throws(() => e.loadTrack('A', track('t2')), /playing/);
});

test('rejects out-of-range values', () => {
  const e = new DjEngine();
  e.loadTrack('A', track('t1', { bpm: 120 }));
  assert.throws(() => e.setGain('A', 1.5));
  assert.throws(() => e.setEq('A', 'low', 20));
  assert.throws(() => e.setCrossfader(2));
  assert.throws(() => e.setTempo('A', 300));
  assert.throws(() => e.seek('A', 9999));
  assert.throws(() => e.setGain('A', Number.NaN));
});

test('crossfader routes audio between left and right decks', () => {
  const e = new DjEngine();
  e.loadTrack('A', track('a'));
  e.loadTrack('B', track('b'));
  e.loadTrack('C', track('c'));
  e.play('A'); e.play('B'); e.play('C');
  e.setCrossfader(-1);
  assert.ok(e.isAudible('A'));
  assert.ok(!e.isAudible('B'));
  assert.ok(e.isAudible('C'), 'thru deck ignores crossfader');
  e.setCrossfader(1);
  assert.ok(!e.isAudible('A'));
  assert.ok(e.isAudible('B'));
  e.setCrossfader(0);
  assert.ok(Math.abs(e.outputLevel('A') - Math.SQRT1_2) < 1e-9, 'constant-power centre');
});

test('history records each track once per load', () => {
  const e = new DjEngine();
  e.loadTrack('A', track('t1'));
  e.play('A'); e.pause('A'); e.play('A');
  assert.deepEqual(e.snapshot().history.map((t) => t.id), ['t1']);
});

test('a throwing listener does not break playback', () => {
  const e = new DjEngine();
  e.on('trackEnded', () => { throw new Error('boom'); });
  e.loadTrack('A', track('t1', { durationSec: 1 }));
  e.play('A');
  assert.doesNotThrow(() => e.advance(2));
});

test('a buffering deck does not advance', () => {
  const e = new DjEngine();
  e.loadTrack('A', track('t1'));
  e.play('A');
  e.setBuffering('A', true);
  e.advance(2);
  assert.equal(e.deck('A').positionSec, 0);
  e.setBuffering('A', false);
  e.advance(2);
  assert.equal(e.deck('A').positionSec, 2);
});
