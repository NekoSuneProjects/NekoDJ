/** Peak amplitude per bucket (0..1), for drawing an overview waveform. */
export function computePeaks(channels: Float32Array[], buckets: number): Float32Array {
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(buckets);
  if (n === 0 || buckets <= 0) return out;
  const size = n / buckets;
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor(b * size);
    const e = Math.min(n, Math.floor((b + 1) * size));
    let peak = 0;
    for (const c of channels) {
      for (let i = s; i < e; i++) {
        const v = Math.abs(c[i]!);
        if (v > peak) peak = v;
      }
    }
    out[b] = Math.min(1, peak);
  }
  return out;
}
