/**
 * Local NekoDJ server: serves the UI and lets it import music from a folder path.
 *
 * Safety:
 * - Listens on 127.0.0.1 only.
 * - API calls need the `X-NekoDJ` header, which other websites can't send without a
 *   CORS preflight this server never approves, and a localhost Host header
 *   (blocks DNS rebinding).
 * - Only audio files are served, and only from folders the user scanned in this run.
 * - Symlinks are not followed; scans are capped.
 */
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';

export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.oga', '.flac', '.m4a', '.aac', '.opus', '.webm'];
const AUDIO_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.flac': 'audio/flac',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/ogg', '.webm': 'audio/webm',
};
const STATIC_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const SKIP_DIRS = new Set(['node_modules', '$recycle.bin', 'system volume information', '.git']);
export const MAX_SCAN_FILES = 20_000;

export function isAudioPath(p: string): boolean {
  return AUDIO_EXTENSIONS.includes(path.extname(p).toLowerCase());
}

function norm(p: string): string {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

/** Is `p` the root itself or inside it (no `..` escapes)? */
export function isInside(p: string, root: string): boolean {
  const rel = path.relative(norm(root), norm(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export interface ScannedFile {
  path: string;
  name: string;
  size: number;
  /** Folder relative to the scanned root, for display. */
  folder: string;
}

/** Recursively list audio files under `root`. Doesn't follow symlinks. */
export async function scanFolder(root: string, limit = MAX_SCAN_FILES): Promise<{ files: ScannedFile[]; truncated: boolean }> {
  const base = path.resolve(root);
  const files: ScannedFile[] = [];
  const stack = [base];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue; // unreadable folder: skip, keep going
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name.toLowerCase())) stack.push(full);
      } else if (e.isFile() && isAudioPath(e.name)) {
        if (files.length >= limit) return { files, truncated: true };
        const s = await stat(full).catch(() => null);
        if (s) files.push({ path: full, name: e.name, size: s.size, folder: path.relative(base, dir) });
      }
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  return { files, truncated: false };
}

export interface ServerOptions {
  /** Directory with index.html, styles.css and dist/. */
  uiDir: string;
  port: number;
}

export function startServer(opts: ServerOptions): Promise<{ port: number; close: () => void }> {
  const roots = new Set<string>();
  const uiDir = path.resolve(opts.uiDir);

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const api = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return json(res, 403, { error: 'Bad host' });
    if (req.headers['x-nekodj'] !== '1') return json(res, 403, { error: 'Missing X-NekoDJ header' });

    if (url.pathname === '/api/ping') return json(res, 200, { ok: true, platform: process.platform });

    if (url.pathname === '/api/scan') {
      const p = url.searchParams.get('path')?.trim().replace(/^"(.*)"$/, '$1');
      if (!p) return json(res, 400, { error: 'Give a folder path' });
      const s = await stat(p).catch(() => null);
      if (!s) return json(res, 404, { error: `Folder not found: ${p}` });
      if (!s.isDirectory()) return json(res, 400, { error: `Not a folder: ${p}` });
      roots.add(path.resolve(p));
      return json(res, 200, { root: path.resolve(p), ...(await scanFolder(p)) });
    }

    if (url.pathname === '/api/allow') {
      // Re-authorise a folder saved in an earlier session, without rescanning it.
      const p = url.searchParams.get('path');
      const s = p ? await stat(p).catch(() => null) : null;
      if (!p || !s?.isDirectory()) return json(res, 404, { error: `Folder not found: ${p ?? ''}` });
      roots.add(path.resolve(p));
      return json(res, 200, { ok: true });
    }

    if (url.pathname === '/api/file') {
      const p = url.searchParams.get('path');
      if (!p || !isAudioPath(p)) return json(res, 400, { error: 'Not an audio file' });
      if (![...roots].some((r) => isInside(p, r))) return json(res, 403, { error: 'File is outside the folders you added' });
      const s = await stat(p).catch(() => null);
      if (!s?.isFile()) return json(res, 404, { error: 'File not found' });
      res.writeHead(200, {
        'Content-Type': AUDIO_TYPES[path.extname(p).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': s.size,
        'Cache-Control': 'no-store',
      });
      createReadStream(p).on('error', () => res.destroy()).pipe(res);
      return;
    }
    json(res, 404, { error: 'Unknown API' });
  };

  const serveStatic = async (res: ServerResponse, url: URL) => {
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.join(uiDir, rel);
    if (!isInside(file, uiDir)) return json(res, 403, { error: 'Forbidden' });
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) return json(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': STATIC_TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    createReadStream(file).pipe(res);
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const handler = url.pathname.startsWith('/api/') ? api(req, res, url) : serveStatic(res, url);
    handler.catch((e: unknown) => {
      if (!res.headersSent) json(res, 500, { error: e instanceof Error ? e.message : String(e) });
      else res.destroy();
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ port: typeof addr === 'object' && addr ? addr.port : opts.port, close: () => server.close() });
    });
  });
}
