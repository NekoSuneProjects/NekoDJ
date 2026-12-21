import { DECK_IDS } from '../src/index.ts';
import { App } from './app.ts';
import { DeckView } from './deck-view.ts';
import { h, toast } from './dom.ts';
import { AfkPanel, AssistantPanel, LibraryPanel, LogPanel, QueuePanel, type Panel } from './panels.ts';

const app = new App();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Decks
const decks = DECK_IDS.map((id) => new DeckView(app, id));
$('decks').append(...decks.map((d) => d.el));

// Mixer
const xf = $<HTMLInputElement>('crossfader');
xf.oninput = () => app.act({ type: 'setCrossfader', value: Number(xf.value) });
xf.ondblclick = () => app.act({ type: 'setCrossfader', value: 0 });
const master = $<HTMLInputElement>('master');
master.oninput = () => app.session.engine.setMaster(Number(master.value));
app.session.engine.setMaster(Number(master.value));

// Tabs
const panels: Panel[] = [new LibraryPanel(app), new QueuePanel(app), new AssistantPanel(app), new AfkPanel(app), new LogPanel(app)];
let current: Panel | null = null;
const tabBtns = panels.map((p) => h('button', { onclick: () => show(p) }, p.title));
$('tabs').append(...tabBtns);
function show(p: Panel): void {
  current?.unmount?.();
  current = p;
  tabBtns.forEach((b, i) => b.classList.toggle('sel', panels[i] === p));
  const root = $('panel');
  root.replaceChildren();
  p.mount(root);
}
show(panels[0]!);

// Header status
function stopAi(): void {
  if (app.session.afk.status === 'off') return toast('AFK mode is not running');
  app.session.afk.emergencyStop();
  toast('Emergency stop: AI locked out, AutoDJ keeps the music going', 'error');
}
$('stop-ai').onclick = stopAi;
function renderStatus(): void {
  const { autodj, afk, library } = app.session;
  const running = app.ctx.state === 'running';
  const afkClass = afk.status === 'active' ? 'ok' : afk.status === 'off' ? '' : 'warn';
  $('status').replaceChildren(
    h('span', { class: `pill ${running ? 'ok' : 'bad'}` }, running ? 'Audio on' : 'Audio off'),
    h('span', { class: `pill ${autodj.isEnabled ? 'ok' : ''}` }, `AutoDJ ${autodj.isEnabled ? 'on' : 'off'}`),
    h('span', { class: `pill ${afkClass}` }, `AFK ${afk.status}`),
    h('span', { class: 'pill' }, `${library.all().length} tracks`),
  );
}

// Render loops: decks every frame, panels and status twice a second.
function frame(): void {
  for (const d of decks) d.update();
  if (document.activeElement !== xf) xf.value = String(app.session.engine.mixerState().crossfader);
  $('master-meter').style.width = `${Math.min(100, app.audio.masterLevel() * 250)}%`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => {
  renderStatus();
  current?.refresh?.();
}, 500);
renderStatus();

// Hotkeys
window.addEventListener('keydown', (e) => {
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const combo = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', key].filter(Boolean).join('+');
  if (combo === 'Ctrl+Shift+X') {
    e.preventDefault();
    stopAi();
  } else if (app.session.afk.status !== 'off' && app.session.afk.handleHotkey(combo)) {
    e.preventDefault();
    toast('Manual takeover: AI and AutoDJ stopped, decks left playing', 'info');
  }
});

// Drag & drop import
const drop = $('drop');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  drop.classList.add('show');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) drop.classList.remove('show');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  drop.classList.remove('show');
  const dt = e.dataTransfer;
  if (!dt) return;
  // Handles must be requested synchronously, before the drop event ends.
  const items = [...dt.items].filter((i) => i.kind === 'file');
  if (items.length && items.every((i) => i.getAsFileSystemHandle)) {
    const pending = items.map((i) => i.getAsFileSystemHandle!());
    void Promise.all(pending).then(async (handles) => {
      const files: FileSystemFileHandle[] = [];
      for (const hd of handles) {
        if (hd?.kind === 'directory') await app.addFolderHandle(hd as FileSystemDirectoryHandle);
        else if (hd?.kind === 'file') files.push(hd as FileSystemFileHandle);
      }
      if (files.length) await app.addFileHandles(files);
    });
  } else {
    app.addSessionFiles([...dt.files]);
  }
});

// Browsers only allow audio after a user gesture.
const overlay = $('start');
$('start-btn').onclick = async () => {
  await app.audio.resume();
  overlay.classList.add('hidden');
};
if (app.ctx.state === 'running') overlay.classList.add('hidden');
app.start();
void app.init();

// Debugging handle for the browser console (e.g. nekodj.session.engine.snapshot()).
(window as unknown as { nekodj: App }).nekodj = app;
