/**
 * Local tempo estimation: onset-strength envelope + autocorrelation with a mild
 * tempo prior. Pure, synchronous and allocation-light. Run it off the audio path
 * (e.g. after decoding, or in a worker); never inside an audio callback.
 *
 * Returns a confidence so callers can show the estimate as uncertain. Half/double
 * tempo confusion is a known limitation of this method (e.g. 174 may read as 87).
 */

export interface BpmEstimate {
  bpm: number;
  /** 0..1, how clearly one tempo stands out. Below ~0.3, treat as a guess. */
  confidence: number;
}

export interface BpmOptions {
  minBpm?: number;
  maxBpm?: number;
  /** Only analyse this many seconds (from `offsetSec`). */
  maxSeconds?: number;
  offsetSec?: number;
}

/** Analysis hop of roughly 6 ms, as a power of two. */
export function hopFor(sampleRate: number): number {
  return 2 ** Math.round(Math.log2(sampleRate * 0.006));
}

/** Mix channels to mono without copying when there is only one. */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]!;
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i]! += c[i]! / channels.length;
  return out;
}

/** Positive change in log energy per hop, with the local mean removed. */
export function onsetEnvelope(samples: Float32Array, hop: number, start = 0, end = samples.length): Float32Array {
  const HOP = hop;
  const WIN = hop * 2;
  const frames = Math.max(0, Math.floor((end - start - WIN) / HOP));
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const s = start + f * HOP;
    for (let i = 0; i < WIN; i++) {
      const v = samples[s + i]!;
      sum += v * v;
    }
    energy[f] = Math.log(1e-10 + sum / WIN);
  }
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) onset[f] = Math.max(0, energy[f]! - energy[f - 1]!);
  // Remove slowly varying background so only sharp attacks remain.
  const half = 32;
  const out = new Float32Array(frames);
  let acc = 0;
  for (let f = 0; f < Math.min(frames, half); f++) acc += onset[f]!;
  for (let f = 0; f < frames; f++) {
    if (f + half < frames) acc += onset[f + half]!;
    if (f - half - 1 >= 0) acc -= onset[f - half - 1]!;
    const lo = Math.max(0, f - half);
    const hi = Math.min(frames - 1, f + half);
    out[f] = Math.max(0, onset[f]! - acc / (hi - lo + 1));
  }
  // Light smoothing so beat periods that fall between frames still correlate.
  const k = [1, 2, 3, 2, 1];
  const smooth = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let v = 0;
    for (let j = 0; j < 5; j++) v += k[j]! * (out[f + j - 2] ?? 0);
    smooth[f] = v / 9;
  }
  return smooth;
}

function autocorr(env: Float32Array, lag: number): number {
  let sum = 0;
  const n = env.length - lag;
  for (let i = 0; i < n; i++) sum += env[i]! * env[i + lag]!;
  return n > 0 ? sum / n : 0;
}

export function detectBpm(channels: Float32Array[], sampleRate: number, opts: BpmOptions = {}): BpmEstimate | null {
  const minBpm = opts.minBpm ?? 70;
  const maxBpm = opts.maxBpm ?? 180;
  const mono = toMono(channels);
  const start = Math.floor((opts.offsetSec ?? 0) * sampleRate);
  const end = Math.min(mono.length, start + Math.floor((opts.maxSeconds ?? 120) * sampleRate));
  const hop = hopFor(sampleRate);
  const env = onsetEnvelope(mono, hop, start, end);
  const fps = sampleRate / hop;
  if (env.length < fps * 5) return null; // need at least ~5 s

  const lagFor = (bpm: number) => (60 / bpm) * fps;
  const minLag = Math.floor(lagFor(maxBpm));
  const maxLag = Math.ceil(lagFor(minBpm));
  if (maxLag * 2 >= env.length) return null;

  const ac = new Float64Array(maxLag * 2 + 2);
  for (let lag = 1; lag < ac.length; lag++) ac[lag] = autocorr(env, lag);

  let mean = 0;
  for (let lag = minLag; lag <= maxLag; lag++) mean += ac[lag]!;
  mean /= maxLag - minLag + 1;
  if (!(mean > 0)) return null;

  let bestLag = -1;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    // Comb: real beats also correlate at twice the period.
    const comb = ac[lag]! + 0.5 * ac[lag * 2]!;
    // Mild log-normal prior centred on 120 BPM to break octave ties.
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 1.0) ** 2);
    const score = comb * (0.85 + 0.15 * prior);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  // Parabolic interpolation around the peak for sub-frame precision.
  const y0 = ac[bestLag - 1] ?? ac[bestLag]!;
  const y1 = ac[bestLag]!;
  const y2 = ac[bestLag + 1] ?? ac[bestLag]!;
  const denom = y0 - 2 * y1 + y2;
  const shift = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0;
  const bpm = (60 * fps) / (bestLag + shift);

  const peakRatio = ac[bestLag]! / mean;
  const confidence = Math.max(0, Math.min(1, (peakRatio - 1) / 3));
  return { bpm: Math.round(bpm * 100) / 100, confidence: Math.round(confidence * 100) / 100 };
}
