import {
  bpmCompatibility,
  compatibility,
  DECK_IDS,
  rankCandidates,
  toCamelot,
  transitionWarnings,
  type Actor,
  type DjAction,
  type Recommendation,
  type Track,
} from '../src/index.ts';
import type { App } from './app.ts';
import { fmtTime, h, pct, toast } from './dom.ts';

export interface Panel {
  readonly title: string;
  /** Build the panel into a fresh container. */
  mount(root: HTMLElement): void;
  /** Called about twice a second while the panel is visible. */
  refresh?(): void;
  unmount?(): void;
}

function bpmCell(t: Track): HTMLElement {
  if (!t.bpm) return h('td', { class: 'num uncertain', title: 'No tempo detected' }, '?');
  const unsure = (t.analysisConfidence ?? 0) < 0.5;
  return h('td', { class: `num ${unsure ? 'uncertain' : ''}`, title: `Detected automatically, confidence ${pct(t.analysisConfidence ?? 0)}` }, `${unsure ? '~' : ''}${t.bpm.toFixed(1)}`);
}

// ─── Library ────────────────────────────────────────────────────────────────

export class LibraryPanel implements Panel {
  readonly title = 'Library';
  private readonly app: App;
  private search = '';
  private body: HTMLElement | null = null;
  private status: HTMLElement | null = null;
  private off: (() => void) | null = null;

  constructor(app: App) {
    this.app = app;
  }

  mount(root: HTMLElement): void {
    const file = h('input', { type: 'file', multiple: true, accept: 'audio/*', style: 'display:none' });
    file.onchange = () => {
      void this.app.importFiles([...(file.files ?? [])]);
      file.value = '';
    };
    const search = h('input', { type: 'text', placeholder: 'Search title, artist, genre…', value: this.search, style: 'width:260px' });
    search.oninput = () => {
      this.search = search.value;
      this.renderRows();
    };
    this.status = h('span', { class: 'hint' });
    this.body = h('tbody');
    root.append(
      h('div', { class: 'row', style: 'margin-bottom:10px' }, h('button', { class: 'primary', onclick: () => file.click() }, 'Add music…'), file, search, this.status),
      h('p', { class: 'hint' }, 'Files stay on your computer. BPM is detected automatically; values marked ~ are uncertain. Keys are not detected yet, so type them in (e.g. Am, F#, 8A) to improve suggestions. You can also drop files anywhere on the page.'),
      h('table', {}, h('thead', {}, h('tr', {}, ...['Title', 'Artist', 'BPM', 'Key', 'Genre', 'Length', 'Load', ''].map((c) => h('th', {}, c)))), this.body),
    );
    this.off = this.app.onLibraryChange(() => this.renderRows());
    this.renderRows();
  }

  unmount(): void {
    this.off?.();
  }

  private renderRows(): void {
    if (!this.body || !this.status) return;
    const { library } = this.app.session;
    const { done, total } = this.app.importing;
    this.status.textContent = total ? `Analysing ${done + 1} of ${total}…` : `${library.all().length} tracks`;
    const rows = library.search(this.search).map((t) => {
      const key = h('input', { type: 'text', value: t.key ?? '', placeholder: '—' });
      key.onchange = () => {
        const v = key.value.trim();
        if (v && !toCamelot(v)) {
          key.classList.add('invalid');
          return toast(`"${v}" isn't a key I understand. Try Am, F#, Bbm or 8A.`);
        }
        key.classList.remove('invalid');
        library.update(t.id, { key: v || undefined });
      };
      const genre = h('input', { type: 'text', value: t.genre ?? '', placeholder: '—' });
      genre.onchange = () => library.update(t.id, { genre: genre.value.trim() || undefined });
      const loadBtns = DECK_IDS.map((d) =>
        h('button', { class: 'small', title: `Load on deck ${d}`, onclick: () => this.app.act({ type: 'loadTrack', deck: d, trackId: t.id }) }, d),
      );
      return h(
        'tr',
        { style: t.available === false ? 'opacity:0.4' : '' },
        h('td', {}, t.title),
        h('td', {}, t.artist),
        bpmCell(t),
        h('td', {}, key),
        h('td', {}, genre),
        h('td', { class: 'num' }, fmtTime(t.durationSec)),
        h('td', {}, h('div', { class: 'row' }, ...loadBtns)),
        h('td', {}, h('button', { class: 'small', onclick: () => this.app.act({ type: 'queueAdd', trackId: t.id }) && toast(`Queued "${t.title}"`, 'info') }, '+ Queue')),
      );
    });
    this.body.replaceChildren(...rows);
    if (rows.length === 0) this.body.append(h('tr', {}, h('td', { colspan: 8, class: 'hint' }, 'No tracks yet. Click "Add music…" or drop audio files here.')));
  }
}

// ─── Queue & AutoDJ ─────────────────────────────────────────────────────────

export class QueuePanel implements Panel {
  readonly title = 'Queue & AutoDJ';
  private readonly app: App;
  private list: HTMLElement | null = null;
  private log: HTMLElement | null = null;
  private toggle: HTMLButtonElement | null = null;
  private lastKey = '';

  constructor(app: App) {
    this.app = app;
  }

  mount(root: HTMLElement): void {
    const { autodj } = this.app.session;
    this.toggle = h('button', { onclick: () => (autodj.isEnabled ? autodj.stop() : autodj.start(), this.refresh()) });
    const trans = h('input', { type: 'number', min: 1, max: 30, step: 1, value: autodj.options.transitionSec, style: 'width:70px' });
    trans.onchange = () => {
      const v = Number(trans.value);
      if (v >= 1 && v <= 30) autodj.options.transitionSec = v;
      else toast('Transition must be 1–30 seconds');
    };
    this.list = h('div');
    this.log = h('div', { class: 'log' });
    this.lastKey = '';
    root.append(
      h('div', { class: 'two-col' },
        h('div', {},
          h('h3', {}, 'AutoDJ'),
          h('div', { class: 'row' }, this.toggle, h('label', {}, 'Crossfade', trans, 'seconds')),
          h('p', { class: 'hint' }, 'AutoDJ plays the queue on decks A and B, crossfading and matching tempo when the gap is under 8%. Stopping AutoDJ leaves the music playing.'),
          h('h3', {}, 'Queue'),
          this.list,
        ),
        h('div', {}, h('h3', {}, 'AutoDJ activity'), this.log),
      ),
    );
    this.refresh();
  }

  refresh(): void {
    const { autodj, queue, library } = this.app.session;
    if (this.toggle) {
      this.toggle.textContent = autodj.isEnabled ? 'AutoDJ on (click to stop)' : 'Start AutoDJ';
      this.toggle.className = autodj.isEnabled ? 'on' : 'primary';
    }
    const ids = queue.list();
    const key = ids.join('|');
    if (this.list && key !== this.lastKey) {
      this.lastKey = key;
      const rows = ids.map((id, i) => {
        const t = library.get(id);
        return h('tr', {},
          h('td', { class: 'num' }, i + 1),
          h('td', {}, t?.title ?? id),
          h('td', {}, t?.artist ?? ''),
          t ? bpmCell(t) : h('td', {}),
          h('td', {}, h('div', { class: 'row' },
            h('button', { class: 'small', disabled: i === 0, title: 'Move up', onclick: () => this.moveUp(id, i) }, '↑'),
            h('button', { class: 'small', title: 'Remove', onclick: () => this.app.act({ type: 'queueRemove', trackId: id }) }, '✕'),
          )),
        );
      });
      this.list.replaceChildren(
        rows.length ? h('table', {}, h('tbody', {}, ...rows)) : h('p', { class: 'hint' }, 'The queue is empty. Add tracks from the Library, or let AFK mode pick them.'),
      );
    }
    if (this.log) {
      this.log.replaceChildren(...autodj.log().slice(-40).reverse().map((e) => h('div', { class: e.kind === 'error' ? 'bad' : '' }, `${e.kind}: ${e.message}`)));
    }
  }

  private moveUp(id: string, i: number): void {
    if (this.app.act({ type: 'queueRemove', trackId: id })) this.app.act({ type: 'queueAdd', trackId: id, position: i - 1 });
  }
}

// ─── AI Assistant ───────────────────────────────────────────────────────────

export class AssistantPanel implements Panel {
  readonly title = 'AI Assistant';
  private readonly app: App;
  private now: HTMLElement | null = null;
  private cards: HTMLElement | null = null;
  private lastFrom: string | null | undefined = undefined;

  constructor(app: App) {
    this.app = app;
  }

  mount(root: HTMLElement): void {
    this.now = h('div', { class: 'card' });
    this.cards = h('div', { class: 'cards' });
    this.lastFrom = undefined;
    root.append(
      h('p', { class: 'hint' }, 'Suggestions only: nothing changes until you press Accept, and accepted actions are logged as yours. Scores come from BPM, key and energy data, and the confidence shows how much of that data exists and how reliable it is. This assistant runs locally; no cloud AI is used.'),
      h('h3', {}, 'Now'),
      this.now,
      h('div', { class: 'row', style: 'margin:14px 0 8px' }, h('h3', { style: 'margin:0' }, 'Suggested next tracks'), h('button', { class: 'small', onclick: () => this.renderSuggestions() }, 'Refresh')),
      this.cards,
    );
    this.refresh();
  }

  refresh(): void {
    const { engine } = this.app.session;
    const live = this.app.liveDeck();
    const liveTrack = live ? engine.deck(live).track : null;
    if (this.now) {
      const other = live ? this.app.liveDeck(live) : null;
      const otherTrack = other ? engine.deck(other).track : null;
      this.now.replaceChildren(
        liveTrack ? h('div', {}, h('b', {}, `Deck ${live}: `), `${liveTrack.title} — ${liveTrack.artist}`) : h('span', { class: 'hint' }, 'Nothing playing.'),
        ...(liveTrack && otherTrack ? [this.compatView(liveTrack, otherTrack, `Mixing with deck ${other}`)] : []),
      );
    }
    const fromId = liveTrack?.id ?? null;
    if (fromId !== this.lastFrom) {
      this.lastFrom = fromId;
      this.renderSuggestions();
    }
  }

  private compatView(from: Track, to: Track, label: string): HTMLElement {
    const c = compatibility(from, to);
    const warnings = transitionWarnings(c);
    return h('div', { style: 'margin-top:8px' },
      h('div', {}, `${label}: "${to.title}". Match ${pct(c.score)}, confidence ${pct(c.confidence)}`),
      h('ul', {}, ...c.reasons.map((r) => h('li', {}, r)), ...warnings.map((w) => h('li', { class: 'warn' }, `⚠ ${w}`))),
    );
  }

  private renderSuggestions(): void {
    if (!this.cards) return;
    const { engine, library } = this.app.session;
    const live = this.app.liveDeck();
    const from = live ? engine.deck(live).track : null;
    const snap = engine.snapshot();
    const exclude = new Set([
      ...snap.history.slice(-15).map((t) => t.id),
      ...DECK_IDS.flatMap((d) => (snap.decks[d].track ? [snap.decks[d].track!.id] : [])),
    ]);
    const ranked = rankCandidates(from, library.all().filter((t) => t.available !== false && !exclude.has(t.id))).slice(0, 6);
    if (ranked.length === 0) {
      this.cards.replaceChildren(h('p', { class: 'hint' }, 'Add more tracks to the library to get suggestions.'));
      return;
    }
    this.cards.replaceChildren(
      ...ranked.map(({ track, score, reasons, confidence }) => {
        const warnings = from ? transitionWarnings(compatibility(from, track)) : [];
        const deck = this.app.freeDeck();
        const actions: DjAction[] = [];
        if (deck) {
          actions.push({ type: 'loadTrack', deck, trackId: track.id });
          const liveBpm = live ? engine.effectiveBpm(live) : null;
          const m = liveBpm && track.bpm ? bpmCompatibility(liveBpm, track.bpm) : null;
          if (m && liveBpm && Math.abs(m.pitchChangePct) <= 8) actions.push({ type: 'setTempo', deck, bpm: track.bpm! * (liveBpm / m.effectiveBpm) });
        }
        const rec: Recommendation = {
          id: crypto.randomUUID(),
          summary: `Load "${track.title}"${deck ? ` on deck ${deck}` : ''}`,
          rationale: reasons,
          confidence,
          actions,
        };
        return h('div', { class: 'card' },
          h('div', { class: 'head' },
            h('div', {}, h('b', {}, track.title), ` — ${track.artist}`),
            h('div', { class: 'row' },
              h('span', { class: 'bar', title: `Match ${pct(score)}` }, h('div', { style: `width:${score * 100}%` })),
              h('span', { class: 'hint' }, `match ${pct(score)} · confidence ${pct(confidence)}`),
              h('button', { class: 'primary small', disabled: !deck, title: actions.length > 1 ? 'Loads and matches tempo' : '', onclick: () => {
                if (this.app.session.gateway.accept(rec).ok) toast(`${rec.summary}`, 'info');
                else toast('Could not apply the suggestion; see the Action Log', 'error');
              } }, deck ? `Accept: load on ${deck}${actions.length > 1 ? ' + sync' : ''}` : 'No free deck'),
              h('button', { class: 'small', onclick: () => this.app.act({ type: 'queueAdd', trackId: track.id }) && toast(`Queued "${track.title}"`, 'info') }, 'Queue'),
            ),
          ),
          h('ul', {}, ...reasons.map((r) => h('li', {}, r)), ...warnings.map((w) => h('li', { class: 'warn' }, `⚠ ${w}`))),
        );
      }),
    );
  }
}

// ─── AFK DJ ─────────────────────────────────────────────────────────────────

export class AfkPanel implements Panel {
  readonly title = 'AFK DJ';
  private readonly app: App;
  private status: HTMLElement | null = null;
  private log: HTMLElement | null = null;
  private form: HTMLFieldSetElement | null = null;
  private enableBtn: HTMLButtonElement | null = null;

  constructor(app: App) {
    this.app = app;
  }

  mount(root: HTMLElement): void {
    const afk = this.app.session.afk;
    const c = afk.config;
    const num = (v: number | string, attrs: Record<string, unknown> = {}) => h('input', { type: 'number', value: v, ...attrs });
    const duration = num(Math.round(c.durationSec / 60), { min: 1, max: 1440 });
    const bpmMin = num(c.bpmRange?.[0] ?? '', { min: 40, max: 220, placeholder: 'any' });
    const bpmMax = num(c.bpmRange?.[1] ?? '', { min: 40, max: 220, placeholder: 'any' });
    const maxTrans = num(c.maxTransitionSec, { min: 1, max: 30 });
    const genres = h('input', { type: 'text', value: c.allowedGenres.join(', '), placeholder: 'any' });
    const explicit = h('input', { type: 'checkbox', checked: c.allowExplicit });
    const hotkey = h('input', { type: 'text', value: c.takeoverHotkey });

    this.enableBtn = h('button', { class: 'primary', onclick: () => {
      const lo = bpmMin.value ? Number(bpmMin.value) : null;
      const hi = bpmMax.value ? Number(bpmMax.value) : null;
      if ((lo === null) !== (hi === null) || (lo !== null && hi !== null && lo > hi)) return toast('Set both BPM limits (min ≤ max), or leave both empty');
      c.durationSec = Math.max(1, Number(duration.value)) * 60;
      c.bpmRange = lo !== null && hi !== null ? [lo, hi] : null;
      c.maxTransitionSec = Math.max(1, Number(maxTrans.value));
      c.allowedGenres = genres.value.split(',').map((g) => g.trim()).filter(Boolean);
      c.allowExplicit = explicit.checked;
      c.takeoverHotkey = hotkey.value.trim() || 'Ctrl+Shift+T';
      if (afk.candidates().length === 0 && this.app.session.queue.length === 0) {
        return toast('No library tracks match these limits. Add music or loosen the limits.');
      }
      afk.enable();
      this.refresh();
    } }, 'Enable AFK mode');

    this.form = h('fieldset', { style: 'border:0;padding:0;margin:0' },
      h('div', { class: 'form' },
        'Duration (minutes)', duration,
        'BPM range', h('div', { class: 'row' }, bpmMin, '–', bpmMax),
        'Genres (comma separated)', genres,
        'Max transition (seconds)', maxTrans,
        'Allow explicit tracks', explicit,
        'Takeover hotkey', hotkey,
        'Microphone, playlist & broadcast control', h('span', { class: 'hint' }, 'Off: those subsystems are not built yet, so the AI cannot touch them.'),
      ),
    );
    this.status = h('div', { class: 'card' });
    this.log = h('div', { class: 'log' });
    root.append(
      h('div', { class: 'two-col' },
        h('div', {},
          h('h3', {}, 'Settings'),
          this.form,
          h('div', { class: 'row', style: 'margin-top:12px' },
            this.enableBtn,
            h('button', { onclick: () => (afk.manualTakeover(), this.refresh()) }, 'Manual takeover'),
            h('button', { class: 'danger', onclick: () => (afk.emergencyStop(), this.refresh()) }, 'Emergency stop'),
          ),
          h('p', { class: 'hint' }, 'In AFK mode the AI picks tracks within these limits and AutoDJ does the mixing. The AI can only add tracks to the queue. If it fails or times out, plain AutoDJ takes over and the music keeps playing. Emergency stop locks the AI out (Ctrl+Shift+X). Manual takeover stops AutoDJ too and leaves the decks as they are.'),
          h('h3', {}, 'Status'),
          this.status,
        ),
        h('div', {}, h('h3', {}, 'AI activity'), this.log),
      ),
    );
    this.refresh();
  }

  refresh(): void {
    const { afk, policy } = this.app.session;
    const active = afk.status === 'active';
    if (this.form) this.form.disabled = active;
    if (this.enableBtn) this.enableBtn.disabled = active;
    this.status?.replaceChildren(
      h('div', {}, h('b', {}, 'Status: '), afk.status),
      h('div', { class: 'hint' }, `AI permissions: ${policy.list('ai').join(', ') || 'none'}`),
      h('div', { class: 'hint' }, `Matching tracks available: ${afk.candidates().length}`),
    );
    this.log?.replaceChildren(
      ...afk.log().slice(-80).reverse().map((e) =>
        h('div', { class: ['failure', 'fallback', 'emergency-stop'].includes(e.kind) ? 'bad' : '' }, `[${fmtTime(e.elapsedSec)}] ${e.kind}: ${e.message}`),
      ),
    );
  }
}

// ─── Action log ─────────────────────────────────────────────────────────────

export class LogPanel implements Panel {
  readonly title = 'Action Log';
  private readonly app: App;
  private actor: Actor | 'all' = 'all';
  private hideMixer = true;
  private list: HTMLElement | null = null;

  constructor(app: App) {
    this.app = app;
  }

  mount(root: HTMLElement): void {
    const sel = h('select', {}, ...['all', 'user', 'autodj', 'ai'].map((a) => h('option', { value: a, selected: a === this.actor }, a)));
    sel.onchange = () => {
      this.actor = sel.value as Actor | 'all';
      this.refresh();
    };
    const hide = h('input', { type: 'checkbox', checked: this.hideMixer });
    hide.onchange = () => {
      this.hideMixer = hide.checked;
      this.refresh();
    };
    this.list = h('div', { class: 'log' });
    root.append(
      h('div', { class: 'row', style: 'margin-bottom:8px' }, h('label', {}, 'Actor', sel), h('label', {}, hide, 'Hide crossfader / level moves')),
      h('p', { class: 'hint' }, 'Every change to the decks and queue, who made it, and whether it was allowed.'),
      this.list,
    );
    this.refresh();
  }

  refresh(): void {
    if (!this.list) return;
    const noisy = new Set(['setCrossfader', 'setGain', 'setEq', 'setTempo']);
    const entries = this.app.session.gateway
      .history(this.actor === 'all' ? undefined : { actor: this.actor })
      .filter((e) => !this.hideMixer || !noisy.has(e.action.type) || e.status !== 'applied')
      .slice(-300)
      .reverse();
    this.list.replaceChildren(
      ...entries.map((e) =>
        h('div', { class: `actor-${e.actor} ${e.status !== 'applied' ? 'bad' : ''}` },
          `${new Date(e.at).toLocaleTimeString()}  ${e.actor.padEnd(6)} ${e.status.padEnd(7)} ${e.description}${e.reason ? `  (${e.reason})` : ''}${e.error ? `: ${e.error}` : ''}`),
      ),
    );
  }
}
