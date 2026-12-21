import { DjSession, DECK_IDS, type DeckId, type DjAction } from '../src/index.ts';
import { WebAudioBackend } from '../src/audio/webaudio.ts';
import { LocalTrackStore, type AudioOrigin } from '../src/audio/trackstore.ts';
import { toast } from './dom.ts';
import { LibraryDb, requestPersistentStorage, type StoredOrigin, type StoredRoot, type StoredTrack } from './persist.ts';
import { allowFolder, loadPath, scanFolder, serverAvailable } from './server-api.ts';

export const AUDIO_EXT = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|webm)$/i;

interface ImportItem {
  origin: StoredOrigin;
  name: string;
  key: string;
}

export interface ImportProgress {
  active: boolean;
  label: string;
  done: number;
  total: number;
  added: number;
  skipped: number;
  failed: number;
}

/** Same identity for a file however it was added, so re-adding it never re-imports it. */
export function fileKey(f: File): string {
  return `file:${f.name}:${f.size}:${f.lastModified}`;
}

async function* walkDir(dir: FileSystemDirectoryHandle, rel: string[] = []): AsyncGenerator<{ rel: string[]; name: string }> {
  for await (const [name, h] of dir.entries()) {
    if (h.kind === 'directory') {
      if (!name.startsWith('.')) yield* walkDir(h as FileSystemDirectoryHandle, [...rel, name]);
    } else if (AUDIO_EXT.test(name)) {
      yield { rel: [...rel, name], name };
    }
  }
}

async function fileInDir(dir: FileSystemDirectoryHandle, rel: string[]): Promise<File> {
  let d = dir;
  for (const part of rel.slice(0, -1)) d = await d.getDirectoryHandle(part);
  return (await d.getFileHandle(rel.at(-1)!)).getFile();
}

async function hasAccess(h: FileSystemHandle): Promise<boolean> {
  return !h.queryPermission || (await h.queryPermission({ mode: 'read' })) === 'granted';
}

const byPath = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Wires the core session to Web Audio, the saved library and the UI. */
export class App {
  readonly session = new DjSession({ autodj: { transitionSec: 10 }, afk: { durationSec: 60 * 60 } });
  readonly ctx = new AudioContext({ latencyHint: 'playback' });
  readonly store = new LocalTrackStore(this.ctx);
  readonly audio = new WebAudioBackend(this.session.engine, this.store, this.ctx);
  readonly peaks = new Map<string, Float32Array>();
  readonly roots = new Map<string, StoredRoot>();
  /** Folders whose access must be granted again (browser restart, server not running...). */
  readonly lockedRoots = new Set<string>();
  readonly importing: ImportProgress = { active: false, label: '', done: 0, total: 0, added: 0, skipped: 0, failed: 0 };
  serverOk = false;
  private db: LibraryDb | null = null;
  private readonly saved = new Map<string, StoredTrack>();
  private readonly sessionFiles = new Map<string, File>();
  private readonly libraryListeners = new Set<() => void>();
  private importChain: Promise<void> = Promise.resolve();
  private cancelImport = false;
  private lastTime = 0;

  constructor() {
    this.store.onError = (id, msg) => {
      const t = this.session.library.get(id);
      toast(`Can't play "${t?.title ?? id}": ${msg}`, 'error');
      this.session.library.setAvailability(id, false);
      // Don't leave a deck "playing" silence: pause it so AutoDJ moves on.
      for (const d of DECK_IDS) {
        const deck = this.session.engine.deck(d);
        if (deck.playing && deck.track?.id === id) this.session.gateway.submit('user', { type: 'pause', deck: d }, 'audio unavailable');
      }
      this.libraryChanged();
    };
  }

  // ─── Startup: restore the saved library ──────────────────────────────────

  async init(): Promise<void> {
    this.serverOk = await serverAvailable();
    try {
      this.db = await LibraryDb.open();
      void requestPersistentStorage();
    } catch {
      toast("The library can't be saved in this browser. Imports will last until you reload.", 'error');
      return;
    }
    for (const r of await this.db.allRoots()) {
      this.roots.set(r.id, r);
      if (!(await this.rootAccessible(r))) this.lockedRoots.add(r.id);
    }
    const tracks = await this.db.allTracks();
    for (const st of tracks) {
      this.saved.set(st.id, st);
      this.session.library.add(st.track);
      this.peaks.set(st.id, st.peaks);
      this.store.register(st.id, this.toAudioOrigin(st));
      this.session.library.setAvailability(st.id, await this.originAccessible(st.origin));
    }
    this.libraryChanged();
    if (tracks.length) toast(`Library restored: ${tracks.length} tracks`, 'info');
  }

  private async rootAccessible(r: StoredRoot): Promise<boolean> {
    if (r.kind === 'path') {
      if (!this.serverOk || !r.path) return false;
      return allowFolder(r.path).then(() => true, () => false);
    }
    return r.handle ? hasAccess(r.handle) : false;
  }

  private async originAccessible(o: StoredOrigin): Promise<boolean> {
    switch (o.kind) {
      case 'path':
        return this.serverOk && !(o.rootId && this.lockedRoots.has(o.rootId));
      case 'dir':
        return !this.lockedRoots.has(o.rootId);
      case 'file':
        return hasAccess(o.handle);
      case 'session':
        return false; // the browser gave no lasting access; re-adding the file relinks it
    }
  }

  private toAudioOrigin(st: { origin: StoredOrigin; name: string; key: string }): AudioOrigin {
    const o = st.origin;
    const load = async (): Promise<ArrayBuffer> => {
      switch (o.kind) {
        case 'path':
          return loadPath(o.path);
        case 'dir': {
          const root = this.roots.get(o.rootId);
          if (!root?.handle) throw new Error('Its folder was removed');
          if (!(await hasAccess(root.handle))) throw new Error(`Folder "${root.name}" needs reconnecting (Library → Reconnect)`);
          return (await fileInDir(root.handle, o.rel)).arrayBuffer();
        }
        case 'file':
          if (!(await hasAccess(o.handle))) throw new Error('File access needs to be granted again; press its Load button');
          return (await o.handle.getFile()).arrayBuffer();
        case 'session': {
          const f = this.sessionFiles.get(st.key);
          if (!f) throw new Error('Add the file again to play it');
          return f.arrayBuffer();
        }
      }
    };
    return { name: st.name, key: st.key, load };
  }

  // ─── Adding music ───────────────────────────────────────────────────────

  /** Pick single files. Uses lasting browser file access when available. */
  async pickFiles(fallback: () => void): Promise<void> {
    if (!window.showOpenFilePicker) return fallback();
    let handles: FileSystemFileHandle[];
    try {
      handles = await window.showOpenFilePicker({
        multiple: true,
        id: 'nekodj-music',
        types: [{ description: 'Audio', accept: { 'audio/*': ['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus', '.webm'] } }],
      });
    } catch {
      return; // cancelled
    }
    await this.addFileHandles(handles);
  }

  async addFileHandles(handles: FileSystemFileHandle[]): Promise<void> {
    const items: ImportItem[] = [];
    for (const handle of handles) {
      const f = await handle.getFile();
      if (AUDIO_EXT.test(f.name)) items.push({ origin: { kind: 'file', handle }, name: f.name, key: fileKey(f) });
    }
    this.enqueue(items, 'files');
  }

  /** Files without lasting access (older browsers, plain file inputs). Saved, but must be re-added after reload. */
  addSessionFiles(files: File[]): void {
    const items = files
      .filter((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name))
      .sort((a, b) => byPath((a as File & { webkitRelativePath: string }).webkitRelativePath || a.name, (b as File & { webkitRelativePath: string }).webkitRelativePath || b.name))
      .map((f) => {
        const key = fileKey(f);
        this.sessionFiles.set(key, f);
        return { origin: { kind: 'session' } as StoredOrigin, name: f.name, key };
      });
    if (items.length === 0) return toast('No audio files found in that selection');
    this.enqueue(items, 'files');
  }

  /** Pick a folder; everything inside it (including subfolders) is imported. */
  async pickFolder(fallback: () => void): Promise<void> {
    if (!window.showDirectoryPicker) return fallback();
    let handle: FileSystemDirectoryHandle;
    try {
      handle = await window.showDirectoryPicker({ id: 'nekodj-folder', mode: 'read' });
    } catch {
      return;
    }
    await this.addFolderHandle(handle);
  }

  async addFolderHandle(handle: FileSystemDirectoryHandle): Promise<void> {
    for (const r of this.roots.values()) {
      if (r.handle && (await r.handle.isSameEntry(handle))) {
        toast(`"${r.name}" is already in your library: checking it for new files`, 'info');
        return this.rescan(r.id);
      }
    }
    const root: StoredRoot = { id: crypto.randomUUID(), kind: 'dir', name: handle.name, handle, addedAt: Date.now() };
    this.roots.set(root.id, root);
    await this.db?.putRoot(root);
    await this.scanDirRoot(root);
  }

  /** Import every audio file under a folder path on this computer (needs `npm start`). */
  async addFolderPath(path: string): Promise<void> {
    if (!this.serverOk) return toast('Folder paths need the local server. Start NekoDJ with "npm start".', 'error');
    let res;
    try {
      res = await scanFolder(path);
    } catch (e) {
      return toast(e instanceof Error ? e.message : String(e), 'error');
    }
    const norm = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
    let root = [...this.roots.values()].find((r) => r.path && norm(r.path) === norm(res.root));
    if (!root) {
      root = { id: crypto.randomUUID(), kind: 'path', name: res.root.split(/[\\/]/).filter(Boolean).pop() ?? res.root, path: res.root, addedAt: Date.now() };
      this.roots.set(root.id, root);
      await this.db?.putRoot(root);
    }
    this.unlockRoot(root.id);
    if (res.truncated) toast(`That folder has more than ${res.files.length} audio files; only the first ${res.files.length} were imported`);
    const rootId = root.id;
    const items = res.files.map((f) => ({ origin: { kind: 'path', path: f.path, rootId } as StoredOrigin, name: f.name, key: `path:${f.path.toLowerCase()}` }));
    this.markMissing(rootId, new Set(items.map((i) => i.key)));
    if (items.length === 0) toast(`No audio files found in ${res.root}`);
    this.enqueue(items, root.name);
  }

  private async scanDirRoot(root: StoredRoot): Promise<void> {
    if (!root.handle) return;
    const found: { rel: string[]; name: string }[] = [];
    try {
      for await (const f of walkDir(root.handle)) found.push(f);
    } catch (e) {
      return toast(`Couldn't read "${root.name}": ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
    found.sort((a, b) => byPath(a.rel.join('/'), b.rel.join('/')));
    const items = found.map((f) => ({ origin: { kind: 'dir', rootId: root.id, rel: f.rel } as StoredOrigin, name: f.name, key: `dir:${root.id}/${f.rel.join('/')}` }));
    this.markMissing(root.id, new Set(items.map((i) => i.key)));
    if (items.length === 0) toast(`No audio files found in "${root.name}"`);
    this.enqueue(items, root.name);
  }

  /** Tracks of a folder that disappeared from disk become unavailable (not deleted). */
  private markMissing(rootId: string, present: Set<string>): void {
    for (const st of this.saved.values()) {
      if ('rootId' in st.origin && st.origin.rootId === rootId && !present.has(st.key)) this.session.library.setAvailability(st.id, false);
    }
  }

  async rescan(rootId: string): Promise<void> {
    const r = this.roots.get(rootId);
    if (!r) return;
    if (r.kind === 'path' && r.path) return this.addFolderPath(r.path);
    if (r.handle && !(await hasAccess(r.handle))) {
      if (!(await this.reconnect(rootId))) return;
    }
    await this.scanDirRoot(r);
  }

  /** Grant access again to a saved folder. Call from a click handler. */
  async reconnect(rootId: string): Promise<boolean> {
    const r = this.roots.get(rootId);
    if (!r) return false;
    let ok = false;
    if (r.kind === 'path') {
      if (!this.serverOk) toast('Folder paths need the local server. Start NekoDJ with "npm start".', 'error');
      else ok = await allowFolder(r.path!).then(() => true, (e: unknown) => (toast(String(e), 'error'), false));
    } else if (r.handle) {
      ok = (await r.handle.requestPermission?.({ mode: 'read' })) === 'granted' || (await hasAccess(r.handle));
    }
    if (ok) this.unlockRoot(rootId);
    return ok;
  }

  private unlockRoot(rootId: string): void {
    this.lockedRoots.delete(rootId);
    const ids = [...this.saved.values()].filter((st) => 'rootId' in st.origin && st.origin.rootId === rootId).map((st) => st.id);
    for (const id of ids) this.session.library.setAvailability(id, true);
    this.store.retry(ids);
    this.libraryChanged();
  }

  /** Before loading a track from a click: re-grant single-file access if the browser asks for it. */
  async ensureAccess(trackId: string): Promise<void> {
    const st = this.saved.get(trackId);
    if (st?.origin.kind === 'file' && !(await hasAccess(st.origin.handle))) {
      if ((await st.origin.handle.requestPermission?.({ mode: 'read' })) === 'granted') {
        this.session.library.setAvailability(trackId, true);
        this.store.retry([trackId]);
        this.libraryChanged();
      }
    } else if (st?.origin.kind === 'dir' && this.lockedRoots.has(st.origin.rootId)) {
      await this.reconnect(st.origin.rootId);
    }
  }

  // ─── Import queue ───────────────────────────────────────────────────────

  private enqueue(items: ImportItem[], label: string): void {
    if (items.length === 0) return;
    const p = this.importing;
    if (!p.active) Object.assign(p, { done: 0, total: 0, added: 0, skipped: 0, failed: 0 });
    p.active = true;
    p.total += items.length;
    this.cancelImport = false;
    this.libraryChanged();
    this.importChain = this.importChain.then(() => this.runImport(items, label));
  }

  cancelImports(): void {
    this.cancelImport = true;
  }

  private async runImport(items: ImportItem[], label: string): Promise<void> {
    const p = this.importing;
    let lastRender = 0;
    for (const item of items) {
      if (this.cancelImport) break;
      p.label = label;
      try {
        const existing = this.store.idForKey(item.key);
        if (existing) {
          this.relink(existing, item);
          p.skipped++;
        } else {
          const id = crypto.randomUUID();
          const r = await this.store.import(this.toAudioOrigin(item), id);
          const st: StoredTrack = { id, track: r.track, peaks: r.peaks, origin: item.origin, key: item.key, name: item.name };
          this.saved.set(id, st);
          this.session.library.add(r.track);
          this.peaks.set(id, r.peaks);
          await this.db?.putTrack(st);
          p.added++;
        }
      } catch (e) {
        p.failed++;
        console.warn(`Import failed for ${item.name}`, e);
      }
      p.done++;
      if (performance.now() - lastRender > 400) {
        lastRender = performance.now();
        this.libraryChanged();
      }
      await new Promise((res) => setTimeout(res, 0)); // keep the UI responsive
    }
    if (p.active && (p.done >= p.total || this.cancelImport)) {
      const cancelled = this.cancelImport ? ' (cancelled)' : '';
      toast(`Import finished${cancelled}: ${p.added} added, ${p.skipped} already in library${p.failed ? `, ${p.failed} unreadable` : ''}`, p.failed ? 'warn' : 'info');
      p.active = false;
      if (this.cancelImport) this.importChain = Promise.resolve();
    }
    this.libraryChanged();
  }

  /** A known file was added again: point the saved track at the new access, no re-analysis. */
  private relink(id: string, item: ImportItem): void {
    const st = this.saved.get(id);
    if (!st) return;
    const better = st.origin.kind === 'session' && item.origin.kind !== 'session';
    if (better) {
      st.origin = item.origin;
      void this.db?.putTrack(st);
    }
    this.store.register(id, this.toAudioOrigin({ ...st, origin: better ? item.origin : st.origin, key: item.key }));
    this.session.library.setAvailability(id, true);
  }

  // ─── Editing and removing ───────────────────────────────────────────────

  /** Persist metadata edits (key, genre...). */
  saveTrack(id: string): void {
    const st = this.saved.get(id);
    const t = this.session.library.get(id);
    if (!st || !t) return;
    st.track = { ...t, available: undefined };
    void this.db?.putTrack(st);
  }

  async removeTrack(id: string, notify = true): Promise<void> {
    this.session.library.remove(id);
    this.session.queue.remove(id);
    this.store.unregister(id);
    this.peaks.delete(id);
    this.saved.delete(id);
    await this.db?.deleteTrack(id);
    if (notify) this.libraryChanged();
  }

  async removeRoot(rootId: string): Promise<void> {
    const ids = [...this.saved.values()].filter((st) => 'rootId' in st.origin && st.origin.rootId === rootId).map((st) => st.id);
    for (const id of ids) await this.removeTrack(id, false);
    this.roots.delete(rootId);
    this.lockedRoots.delete(rootId);
    await this.db?.deleteRoot(rootId);
    this.libraryChanged();
  }

  async clearLibrary(): Promise<void> {
    for (const id of [...this.saved.keys()]) await this.removeTrack(id, false);
    for (const t of this.session.library.all()) await this.removeTrack(t.id, false);
    this.roots.clear();
    this.lockedRoots.clear();
    await this.db?.clear();
    this.libraryChanged();
  }

  rootTrackCount(rootId: string): number {
    let n = 0;
    for (const st of this.saved.values()) if ('rootId' in st.origin && st.origin.rootId === rootId) n++;
    return n;
  }

  originKind(trackId: string): StoredOrigin['kind'] | undefined {
    return this.saved.get(trackId)?.origin.kind;
  }

  // ─── Shared helpers ─────────────────────────────────────────────────────

  /** Submit an action as the user. Shows the reason when it is refused. */
  act(action: DjAction, reason?: string): boolean {
    const r = this.session.gateway.submit('user', action, reason);
    if (!r.ok) toast(r.error, 'error');
    return r.ok;
  }

  onLibraryChange(fn: () => void): () => void {
    this.libraryListeners.add(fn);
    return () => this.libraryListeners.delete(fn);
  }

  libraryChanged(): void {
    for (const fn of this.libraryListeners) fn();
  }

  /** The loudest playing deck, i.e. what listeners mostly hear. */
  liveDeck(exclude?: DeckId): DeckId | null {
    let best: DeckId | null = null;
    let level = 0.001;
    for (const id of DECK_IDS) {
      if (id === exclude) continue;
      const l = this.session.engine.outputLevel(id);
      if (l > level) {
        level = l;
        best = id;
      }
    }
    return best;
  }

  /** A deck that isn't playing, preferring the opposite crossfader side to the live deck. */
  freeDeck(): DeckId | null {
    const { engine } = this.session;
    const free = DECK_IDS.filter((d) => !engine.deck(d).playing);
    const live = this.liveDeck();
    if (!live) return free[0] ?? null;
    const liveSide = engine.deck(live).crossfaderSide;
    return free.find((d) => engine.deck(d).crossfaderSide !== liveSide && engine.deck(d).crossfaderSide !== 'thru') ?? free[0] ?? null;
  }

  /** Control-rate scheduler. Runs beside, never inside, the audio thread. */
  start(): void {
    this.lastTime = this.ctx.currentTime;
    setInterval(() => {
      const now = this.ctx.currentTime;
      const dt = Math.min(1, Math.max(0, now - this.lastTime));
      this.lastTime = now;
      if (this.ctx.state !== 'running') return;
      try {
        this.session.tick(dt);
      } catch (e) {
        console.error('tick failed', e);
      }
      const { engine, queue } = this.session;
      this.store.pin([
        ...DECK_IDS.flatMap((d) => (engine.deck(d).track ? [engine.deck(d).track!.id] : [])),
        ...queue.list().slice(0, 2),
      ]);
      this.audio.sync();
    }, 25);
  }
}
