/** Ordered queue of upcoming track ids (the AutoDJ queue). */
export class TrackQueue {
  private items: string[] = [];

  add(trackId: string, position?: number): void {
    if (position === undefined || position >= this.items.length) this.items.push(trackId);
    else this.items.splice(Math.max(0, position), 0, trackId);
  }

  remove(trackId: string): boolean {
    const i = this.items.indexOf(trackId);
    if (i < 0) return false;
    this.items.splice(i, 1);
    return true;
  }

  shift(): string | undefined {
    return this.items.shift();
  }

  peek(): string | undefined {
    return this.items[0];
  }

  has(trackId: string): boolean {
    return this.items.includes(trackId);
  }

  list(): readonly string[] {
    return [...this.items];
  }

  get length(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }
}
