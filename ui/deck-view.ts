import { bpmCompatibility, EQ_MAX_DB, EQ_MIN_DB, type CrossfaderSide, type DeckId, type EqBand } from '../src/index.ts';
import type { App } from './app.ts';
import { fmtTime, h, pct, toast } from './dom.ts';

const COLORS: Record<DeckId, string> = { A: 'var(--deck-a)', B: 'var(--deck-b)', C: 'var(--deck-c)', D: 'var(--deck-d)' };
const PITCH_RANGE = 16; // ± percent shown on the tempo slider
const W = 600;
const H = 64;

export class DeckView {
  readonly el: HTMLElement;
  private readonly app: App;
  private readonly id: DeckId;
  private readonly title = h('div', { class: 't' });
  private readonly artist = h('div', { class: 'a' });
  private readonly flags = h('div', { class: 'deck-flags' });
  private readonly bpm = h('b');
  private readonly pitch = h('span');
  private readonly time = h('span');
  private readonly canvas = h('canvas', { class: 'wave', width: W, height: H, title: 'Click to seek' });
  private readonly playBtn = h('button', { class: 'primary', title: 'Play / pause' }, '▶');
  private readonly tempo = h('input', { type: 'range', min: -PITCH_RANGE, max: PITCH_RANGE, step: 0.05, value: 0 });
  private readonly gain = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 1 });
  private readonly eq: Record<EqBand, HTMLInputElement>;
  private readonly eqVals: Record<EqBand, HTMLElement>;
  private readonly sideBtns: Record<CrossfaderSide, HTMLButtonElement>;
  private readonly meter = h('div');
  private waveCache: { trackId: string; img: HTMLCanvasElement } | null = null;

  constructor(app: App, id: DeckId) {
    this.app = app;
    this.id = id;
    const act = app.act.bind(app);
    const deck = () => app.session.engine.deck(id);

    this.playBtn.onclick = () => act({ type: deck().playing ? 'pause' : 'play', deck: id });
    const cueBtn = h('button', { title: 'Jump to cue (pauses if playing)', onclick: () => this.jumpToCue() }, 'CUE');
    const setCue = h('button', { title: 'Set a cue point here', onclick: () => {
      const d = deck();
      if (d.track) act({ type: 'addCue', deck: id, cue: { positionSec: d.positionSec } });
    } }, 'SET');
    const sync = h('button', { title: 'Match tempo to the live deck', onclick: () => this.sync() }, 'SYNC');
    const reset = h('button', { class: 'small', title: 'Reset to native tempo', onclick: () => act({ type: 'setTempo', deck: id, bpm: null }) }, '0');

    this.tempo.oninput = () => {
      const t = deck().track;
      if (!t?.bpm) return;
      act({ type: 'setTempo', deck: id, bpm: t.bpm * (1 + Number(this.tempo.value) / 100) });
    };
    this.gain.oninput = () => act({ type: 'setGain', deck: id, gain: Number(this.gain.value) });
    this.gain.ondblclick = () => act({ type: 'setGain', deck: id, gain: 1 });

    const mkEq = (band: EqBand) => {
      const input = h('input', { type: 'range', min: EQ_MIN_DB, max: EQ_MAX_DB, step: 0.5, value: 0, title: 'Double-click to reset' });
      input.oninput = () => act({ type: 'setEq', deck: id, band, db: Number(input.value) });
      input.ondblclick = () => act({ type: 'setEq', deck: id, band, db: 0 });
      return input;
    };
    this.eq = { high: mkEq('high'), mid: mkEq('mid'), low: mkEq('low') };
    this.eqVals = { high: h('span', { class: 'v' }), mid: h('span', { class: 'v' }), low: h('span', { class: 'v' }) };

    const mkSide = (side: CrossfaderSide, label: string) =>
      h('button', { onclick: () => act({ type: 'setCrossfaderSide', deck: id, side }) }, label);
    this.sideBtns = { left: mkSide('left', 'A side'), thru: mkSide('thru', 'Thru'), right: mkSide('right', 'B side') };

    this.canvas.onclick = (e) => {
      const d = deck();
      if (!d.track) return;
      const r = this.canvas.getBoundingClientRect();
      act({ type: 'seek', deck: id, positionSec: ((e.clientX - r.left) / r.width) * d.track.durationSec });
    };

    this.el = h(
      'div',
      { class: 'deck', style: `--deck-color: ${COLORS[id]}` },
      h('div', { class: 'deck-head' }, h('div', { class: 'deck-letter' }, id), h('div', { class: 'deck-title' }, this.title, this.artist), this.flags),
      h('div', { class: 'deck-info' }, h('span', {}, this.bpm, ' BPM ', this.pitch), this.time),
      this.canvas,
      h('div', { class: 'row' }, this.playBtn, cueBtn, setCue, sync),
      h('div', { class: 'row' }, h('label', {}, 'Tempo'), this.tempo, reset),
      h(
        'div',
        { class: 'ctrl-grid' },
        'Hi', this.eq.high, this.eqVals.high,
        'Mid', this.eq.mid, this.eqVals.mid,
        'Low', this.eq.low, this.eqVals.low,
        'Vol', this.gain, h('span', { class: 'v' }),
      ),
      h('div', { class: 'row' }, h('div', { class: 'seg' }, this.sideBtns.left, this.sideBtns.thru, this.sideBtns.right)),
      h('div', { class: 'meter' }, this.meter),
    );
  }

  private jumpToCue(): void {
    const d = this.app.session.engine.deck(this.id);
    if (!d.track) return;
    const cue = d.cuePoints[0]?.positionSec ?? 0;
    if (d.playing) this.app.act({ type: 'pause', deck: this.id });
    this.app.act({ type: 'seek', deck: this.id, positionSec: cue });
  }

  private sync(): void {
    const { engine } = this.app.session;
    const d = engine.deck(this.id);
    const master = this.app.liveDeck(this.id);
    if (!d.track?.bpm) return toast(`Deck ${this.id} has no known BPM`);
    if (!master) return toast('No other deck is playing to sync to');
    const target = engine.effectiveBpm(master);
    if (!target) return toast(`Deck ${master} has no known BPM`);
    const m = bpmCompatibility(target, d.track.bpm)!;
    this.app.act({ type: 'setTempo', deck: this.id, bpm: d.track.bpm * (target / m.effectiveBpm) }, `sync to deck ${master}`);
  }

  update(): void {
    const { engine } = this.app.session;
    const d = engine.deck(this.id);
    const t = d.track;
    this.title.textContent = t ? t.title : 'Empty deck';
    this.artist.textContent = t ? t.artist : 'Load a track from the Library tab';
    const live = engine.isAudible(this.id);
    this.el.classList.toggle('live', live);
    this.flags.replaceChildren(
      ...(live ? [h('span', { class: 'pill ok' }, 'LIVE')] : []),
      ...(d.buffering ? [h('span', { class: 'pill warn' }, 'LOADING')] : []),
      ...(this.app.session.autodj.isEnabled && this.app.session.autodj.options.decks.includes(this.id) ? [h('span', { class: 'pill' }, 'AUTO')] : []),
    );

    const bpm = engine.effectiveBpm(this.id);
    this.bpm.textContent = bpm ? bpm.toFixed(1) : '—';
    const unsure = t?.analysisConfidence !== undefined && t.analysisConfidence < 0.5;
    this.bpm.className = unsure ? 'uncertain' : '';
    this.bpm.title = t?.bpm ? `Detected ${t.bpm} BPM, confidence ${pct(t.analysisConfidence ?? 0)}` : '';
    const rate = engine.playbackRate(this.id);
    const pitchPct = (rate - 1) * 100;
    this.pitch.textContent = Math.abs(pitchPct) > 0.01 ? `(${pitchPct > 0 ? '+' : ''}${pitchPct.toFixed(1)}%)` : '';
    this.time.textContent = t ? `${fmtTime(d.positionSec)} / -${fmtTime(engine.remainingSec(this.id))}` : '';

    this.playBtn.textContent = d.playing ? '❚❚' : '▶';
    this.playBtn.disabled = !t;
    this.tempo.disabled = !t?.bpm;
    if (document.activeElement !== this.tempo) this.tempo.value = String(Math.max(-PITCH_RANGE, Math.min(PITCH_RANGE, pitchPct)));
    if (document.activeElement !== this.gain) this.gain.value = String(d.gain);
    (this.gain.nextElementSibling as HTMLElement).textContent = pct(d.gain);
    for (const band of ['high', 'mid', 'low'] as const) {
      if (document.activeElement !== this.eq[band]) this.eq[band].value = String(d.eq[band]);
      this.eqVals[band].textContent = d.eq[band] <= EQ_MIN_DB ? 'kill' : `${d.eq[band] > 0 ? '+' : ''}${d.eq[band]} dB`;
    }
    for (const [side, btn] of Object.entries(this.sideBtns)) btn.classList.toggle('sel', d.crossfaderSide === side);
    this.meter.style.width = `${Math.min(100, this.app.audio.level(this.id) * 250)}%`;
    this.drawWave();
  }

  private drawWave(): void {
    const g = this.canvas.getContext('2d')!;
    const d = this.app.session.engine.deck(this.id);
    g.clearRect(0, 0, W, H);
    if (!d.track) return;
    if (this.waveCache?.trackId !== d.track.id) this.waveCache = this.renderWave(d.track.id);
    if (this.waveCache) g.drawImage(this.waveCache.img, 0, 0);
    const x = (d.positionSec / d.track.durationSec) * W;
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(0, 0, x, H);
    g.fillStyle = '#ffcc4d';
    for (const c of d.cuePoints) {
      const cx = (c.positionSec / d.track.durationSec) * W;
      g.beginPath();
      g.moveTo(cx - 5, 0);
      g.lineTo(cx + 5, 0);
      g.lineTo(cx, 8);
      g.fill();
    }
    g.fillStyle = '#fff';
    g.fillRect(Math.round(x) - 1, 0, 2, H);
  }

  private renderWave(trackId: string): { trackId: string; img: HTMLCanvasElement } | null {
    const peaks = this.app.peaks.get(trackId);
    if (!peaks) return null;
    const img = h('canvas', { width: W, height: H });
    const g = img.getContext('2d')!;
    g.fillStyle = getComputedStyle(this.el).getPropertyValue('--deck-color').trim() || '#4cc2ff';
    const mid = H / 2;
    for (let x = 0; x < W; x++) {
      const p = peaks[Math.floor((x / W) * peaks.length)] ?? 0;
      const hgt = Math.max(1, p * (H - 4));
      g.fillRect(x, mid - hgt / 2, 1, hgt);
    }
    return { trackId, img };
  }
}
