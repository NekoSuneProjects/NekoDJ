import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bpmCompatibility, compatibility, keyCompatibility, toCamelot, transitionWarnings } from '../src/analysis/compatibility.ts';
import { track } from './helpers.ts';

test('parses keys into Camelot', () => {
  assert.deepEqual(toCamelot('Am'), { number: 8, letter: 'A' });
  assert.deepEqual(toCamelot('C'), { number: 8, letter: 'B' });
  assert.deepEqual(toCamelot('F#m'), { number: 11, letter: 'A' });
  assert.deepEqual(toCamelot('Bb minor'), { number: 3, letter: 'A' });
  assert.deepEqual(toCamelot('12b'), { number: 12, letter: 'B' });
  assert.equal(toCamelot('H'), null);
  assert.equal(toCamelot(undefined), null);
});

test('key compatibility follows the wheel', () => {
  assert.equal(keyCompatibility('8A', '8A')!.score, 1);
  assert.equal(keyCompatibility('8A', '9A')!.score, 0.9);
  assert.equal(keyCompatibility('12A', '1A')!.score, 0.9, 'wraps around');
  assert.equal(keyCompatibility('Am', 'C')!.relation, 'relative major/minor');
  assert.ok(keyCompatibility('8A', '2A')!.score < 0.3);
  assert.equal(keyCompatibility('8A', undefined), null);
});

test('bpm compatibility handles half and double time', () => {
  assert.equal(bpmCompatibility(124, 124)!.score, 1);
  const hd = bpmCompatibility(140, 70)!;
  assert.equal(hd.halfOrDoubleTime, true);
  assert.equal(hd.effectiveBpm, 140);
  assert.equal(bpmCompatibility(124, 160)!.score, 0);
  assert.equal(bpmCompatibility(undefined, 120), null);
});

test('missing analysis lowers confidence instead of faking a score', () => {
  const full = compatibility(track('a'), track('b'));
  const partial = compatibility(track('a'), track('b', { key: undefined, energy: undefined }));
  assert.ok(partial.confidence < full.confidence);
  assert.ok(partial.reasons.some((r) => r.includes('Key unknown')));
  const unsure = compatibility(track('a', { analysisConfidence: 0.2 }), track('b'));
  assert.ok(unsure.confidence <= 0.2);
  assert.ok(transitionWarnings(unsure).some((w) => w.includes('Low confidence')));
});

test('warns about clashing transitions', () => {
  const c = compatibility(track('a', { bpm: 124, key: '8A' }), track('b', { bpm: 140, key: '2A' }));
  const w = transitionWarnings(c);
  assert.ok(w.some((x) => x.includes('Tempo')));
  assert.ok(w.some((x) => x.includes('clash')));
});
