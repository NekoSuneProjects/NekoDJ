import { DECK_IDS, type DeckId } from '../core/types.ts';
import type { DjEngine } from '../engine/engine.ts';
import { applySync, IDLE_RENDERER, planDeckSync, type RendererDeckState } from './sync.ts';

/** Supplies decoded audio for a track id, or undefined while it is not ready. */
export interface BufferSource {
  get(trackId: string): AudioBuffer | undefined;
  /** Ask for a track to be decoded. Must not block. */
  request(trackId: string): void;
  /** True if the track's audio could not be read; the backend stops waiting for it. */
  hasFailed(trackId: string): boolean;
}

interface DeckChain {
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  fader: GainNode;
  analyser: AnalyserNode;
  source: AudioBufferSourceNode | null;
  renderer: RendererDeckState;
  meterBuf: Float32Array<ArrayBuffer>;
}

const SMOOTH = 0.015; // seconds; avoids zipper noise on parameter changes

/**
 * Renders DjEngine state with the Web Audio API. Call `sync()` from the control
 * scheduler after each engine tick. All DSP runs on the browser's audio thread;
 * nothing here ever blocks it.
 */
export class WebAudioBackend {
  readonly ctx: AudioContext;
  private readonly engine: DjEngine;
  private readonly buffers: BufferSource;
  private readonly master: GainNode;
  private readonly masterAnalyser: AnalyserNode;
  private readonly chains: Record<DeckId, DeckChain>;
  private readonly masterBuf: Float32Array<ArrayBuffer>;

  constructor(engine: DjEngine, buffers: BufferSource, ctx = new AudioContext({ latencyHint: 'playback' })) {
    this.engine = engine;
    this.buffers = buffers;
    this.ctx = ctx;
    this.master = ctx.createGain();
    // A limiter on the master protects ears, speakers and the stream from clipping.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.1;
    this.masterAnalyser = ctx.createAnalyser();
    this.masterAnalyser.fftSize = 1024;
    this.masterBuf = new Float32Array(this.masterAnalyser.fftSize);
    this.master.connect(limiter).connect(this.masterAnalyser).connect(ctx.destination);

    const make = (): DeckChain => {
      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 250;
      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1000;
      mid.Q.value = 0.8;
      const high = ctx.createBiquadFilter();
      high.type = 'highshelf';
      high.frequency.value = 4000;
      const fader = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      low.connect(mid).connect(high).connect(fader).connect(analyser).connect(this.master);
      return { low, mid, high, fader, analyser, source: null, renderer: IDLE_RENDERER, meterBuf: new Float32Array(analyser.fftSize) };
    };
    this.chains = { A: make(), B: make(), C: make(), D: make() };
  }

  async resume(): Promise<void> {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  /** Audio clock in seconds. Drive engine.advance() from deltas of this. */
  get now(): number {
    return this.ctx.currentTime;
  }

  sync(): void {
    const now = this.ctx.currentTime;
    for (const id of DECK_IDS) {
      const d = this.engine.deck(id);
      const chain = this.chains[id];
      const trackId = d.track?.id ?? null;
      const buffer = trackId ? this.buffers.get(trackId) : undefined;
      if (trackId && !buffer) this.buffers.request(trackId);

      // Hold the engine clock while audio is still decoding, so nothing is skipped.
      const buffering = d.playing && trackId !== null && !buffer && !this.buffers.hasFailed(trackId);
      if (d.buffering !== buffering) this.engine.setBuffering(id, buffering);

      const view = { trackId, playing: d.playing, positionSec: d.positionSec, rate: this.engine.playbackRate(id) };
      for (const cmd of planDeckSync(chain.renderer, view, now, buffer !== undefined)) {
        if (cmd.kind === 'stop') {
          this.stopSource(chain);
        } else if (cmd.kind === 'start' && buffer) {
          const src = this.ctx.createBufferSource();
          src.buffer = buffer;
          src.playbackRate.value = cmd.rate;
          src.connect(chain.low);
          src.start(0, Math.min(cmd.offset, buffer.duration));
          chain.source = src;
        } else if (cmd.kind === 'rate' && chain.source) {
          chain.source.playbackRate.setValueAtTime(cmd.rate, now);
        }
        chain.renderer = applySync(chain.renderer, cmd, now, trackId);
      }

      chain.fader.gain.setTargetAtTime(d.gain * this.engine.crossfaderGain(d.crossfaderSide), now, SMOOTH / 3);
      chain.low.gain.setTargetAtTime(d.eq.low, now, SMOOTH / 3);
      chain.mid.gain.setTargetAtTime(d.eq.mid, now, SMOOTH / 3);
      chain.high.gain.setTargetAtTime(d.eq.high, now, SMOOTH / 3);
    }
    this.master.gain.setTargetAtTime(this.engine.mixerState().master, now, SMOOTH / 3);
  }

  /** RMS level 0..1 after the channel fader. For meters only. */
  level(id: DeckId): number {
    const c = this.chains[id];
    return rms(c.analyser, c.meterBuf);
  }

  masterLevel(): number {
    return rms(this.masterAnalyser, this.masterBuf);
  }

  private stopSource(chain: DeckChain): void {
    if (!chain.source) return;
    try {
      chain.source.stop();
    } catch {
      // already stopped
    }
    chain.source.disconnect();
    chain.source = null;
  }
}

function rms(a: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  a.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i]! * buf[i]!;
  return Math.sqrt(s / buf.length);
}
