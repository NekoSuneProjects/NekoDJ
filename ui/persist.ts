import type { Track } from '../src/index.ts';

/** How to find a track's audio again after a reload. */
export type StoredOrigin =
  /** A file on disk, read through the local server. */
  | { kind: 'path'; path: string; rootId?: string }
  /** A file inside a folder the user picked in the browser. */
  | { kind: 'dir'; rootId: string; rel: string[] }
  /** A single file picked or dropped, with browser file access. */
  | { kind: 'file'; handle: FileSystemFileHandle }
  /** A file the browser gave no lasting access to. Re-add it to relink (no re-analysis). */
  | { kind: 'session' };

export interface StoredRoot {
  id: string;
  kind: 'path' | 'dir';
  name: string;
  path?: string;
  handle?: FileSystemDirectoryHandle;
  addedAt: number;
}

export interface StoredTrack {
  id: string;
  track: Track;
  peaks: Float32Array;
  origin: StoredOrigin;
  /** Origin identity, for skipping duplicates. */
  key: string;
  name: string;
}

const DB_NAME = 'nekodj';
const VERSION = 1;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** The saved library: tracks (with analysis and waveform) and added folders, in IndexedDB. */
export class LibraryDb {
  private readonly db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.db = db;
  }

  static open(): Promise<LibraryDb> {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('roots')) db.createObjectStore('roots', { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(new LibraryDb(r.result));
      r.onerror = () => reject(r.error);
    });
  }

  private store(name: 'tracks' | 'roots', mode: IDBTransactionMode = 'readonly'): IDBObjectStore {
    return this.db.transaction(name, mode).objectStore(name);
  }

  allTracks(): Promise<StoredTrack[]> {
    return req(this.store('tracks').getAll());
  }

  putTrack(t: StoredTrack): Promise<unknown> {
    return req(this.store('tracks', 'readwrite').put(t));
  }

  deleteTrack(id: string): Promise<unknown> {
    return req(this.store('tracks', 'readwrite').delete(id));
  }

  allRoots(): Promise<StoredRoot[]> {
    return req(this.store('roots').getAll());
  }

  putRoot(r: StoredRoot): Promise<unknown> {
    return req(this.store('roots', 'readwrite').put(r));
  }

  deleteRoot(id: string): Promise<unknown> {
    return req(this.store('roots', 'readwrite').delete(id));
  }

  async clear(): Promise<void> {
    await req(this.store('tracks', 'readwrite').clear());
    await req(this.store('roots', 'readwrite').clear());
  }
}

/** Ask the browser to keep our storage instead of evicting it under pressure. */
export async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // best effort
  }
}
