import type { Track } from './types.ts';

/** In-memory music library. Provider-backed libraries can implement the same shape later. */
export class MusicLibrary {
  private readonly tracks = new Map<string, Track>();

  constructor(tracks: Track[] = []) {
    for (const t of tracks) this.add(t);
  }

  add(track: Track): void {
    if (!track.id) throw new Error('Track id is required');
    if (!(track.durationSec > 0)) throw new Error(`Track ${track.id} needs a positive duration`);
    this.tracks.set(track.id, { ...track });
  }

  get(id: string): Track | undefined {
    return this.tracks.get(id);
  }

  all(): Track[] {
    return [...this.tracks.values()];
  }

  isPlayable(id: string): boolean {
    const t = this.tracks.get(id);
    return t !== undefined && t.available !== false;
  }

  /** Edit user-maintained metadata (key, genre, ...). The id and duration cannot change. */
  update(id: string, patch: Partial<Omit<Track, 'id' | 'durationSec'>>): void {
    const t = this.tracks.get(id);
    if (t) Object.assign(t, patch);
  }

  remove(id: string): boolean {
    return this.tracks.delete(id);
  }

  clear(): void {
    this.tracks.clear();
  }

  setAvailability(id: string, available: boolean): void {
    const t = this.tracks.get(id);
    if (t) t.available = available;
  }

  search(query: string): Track[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.all();
    return this.all().filter((t) =>
      [t.title, t.artist, t.genre ?? ''].some((f) => f.toLowerCase().includes(q)),
    );
  }
}
