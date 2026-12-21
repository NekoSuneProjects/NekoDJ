/** Client for the local NekoDJ server (scripts/server.ts), available when run with `npm start`. */
const HEADERS = { 'X-NekoDJ': '1' };

export interface ScannedFile {
  path: string;
  name: string;
  size: number;
  folder: string;
}

async function call<T>(endpoint: string, params: Record<string, string> = {}): Promise<T> {
  const r = await fetch(`/api/${endpoint}?${new URLSearchParams(params)}`, { headers: HEADERS });
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? `Server error ${r.status}`);
  return body;
}

let available: Promise<boolean> | null = null;
/** Is the local server running? (False when the static build is opened from disk.) */
export function serverAvailable(): Promise<boolean> {
  available ??= location.protocol.startsWith('http')
    ? call<{ ok: boolean }>('ping').then((r) => r.ok, () => false)
    : Promise.resolve(false);
  return available;
}

export function scanFolder(path: string): Promise<{ root: string; files: ScannedFile[]; truncated: boolean }> {
  return call('scan', { path });
}

export function allowFolder(path: string): Promise<unknown> {
  return call('allow', { path });
}

export async function loadPath(path: string): Promise<ArrayBuffer> {
  const r = await fetch(`/api/file?${new URLSearchParams({ path })}`, { headers: HEADERS });
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Couldn't read ${path}`);
  }
  return r.arrayBuffer();
}
