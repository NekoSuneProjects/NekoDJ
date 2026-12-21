import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectBpm } from '../src/analysis/bpm.ts';
import { computePeaks } from '../src/analysis/waveform.ts';

const SR = 22050;

/** Synthetic kick pattern: decaying noise bursts on every beat, plus quiet hats off-beat. */
function clickTrack(bpm: number, seconds: number, seed = 1): Float32Array {
  const out = new Float32Array(SR * seconds);
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const beat = (60 / bpm) * SR;
  for (let b = 0; b * beat < out.length; b++) {
    const s = Math.round(b * beat);
    for (let i = 0; i < 2000 && s + i < out.length; i++) out[s + i]! += Math.sin(i / 8) * Math.exp(-i / 300) * 0.9;
    const h = Math.round(s + beat / 2);
    for (let i = 0; i < 300 && h + i < out.length; i++) out[h + i]! += rnd() * Math.exp(-i / 50) * 0.2;
  }
  for (let i = 0; i < out.length; i++) out[i]! += rnd() * 0.01;
  return out;
}

for (const bpm of [90, 120, 124, 128, 140]) {
  test(`detects ${bpm} BPM`, () => {
    const r = detectBpm([clickTrack(bpm, 40)], SR)!;
    assert.ok(r, 'got an estimate');
    assert.ok(Math.abs(r.bpm - bpm) < 1, `expected ~${bpm}, got ${r.bpm}`);
    assert.ok(r.confidence > 0.5, `confidence ${r.confidence}`);
  });
}

test('174 BPM is found at full or half tempo (known octave ambiguity)', () => {
  const r = detectBpm([clickTrack(174, 40)], SR)!;
  assert.ok(Math.abs(r.bpm - 174) < 1.5 || Math.abs(r.bpm - 87) < 1, `got ${r.bpm}`);
});

test('noise gives low confidence', () => {
  let x = 7;
  const noise = Float32Array.from({ length: SR * 30 }, () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1);
  const r = detectBpm([noise], SR);
  assert.ok(r === null || r.confidence < 0.3, `confidence ${r?.confidence}`);
});

test('too-short audio returns null', () => {
  assert.equal(detectBpm([new Float32Array(SR * 2)], SR), null);
});

test('waveform peaks', () => {
  const p = computePeaks([Float32Array.from([0, 0.5, -1, 0.25])], 2);
  assert.deepEqual([...p], [0.5, 1]);
});

test('parses artist and title from file names', async () => {
  const { parseFileName } = await import('../src/audio/trackstore.ts');
  assert.deepEqual(parseFileName('Neko Sune - Fox Run.mp3'), { artist: 'Neko Sune', title: 'Fox Run' });
  assert.deepEqual(parseFileName('just_a_song.flac'), { artist: 'Unknown artist', title: 'just a song' });
});
