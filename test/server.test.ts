import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import path from 'node:path';
import { isAudioPath, isInside, scanFolder, startServer } from '../scripts/server.ts';

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'nekodj-'));
  await mkdir(path.join(root, 'Music', 'House', 'Deep'), { recursive: true });
  await mkdir(path.join(root, 'Music', '.hidden'));
  await mkdir(path.join(root, 'Other'));
  await writeFile(path.join(root, 'Music', 'a.mp3'), 'AAA');
  await writeFile(path.join(root, 'Music', 'House', 'b.FLAC'), 'BB');
  await writeFile(path.join(root, 'Music', 'House', 'Deep', 'c.wav'), 'C');
  await writeFile(path.join(root, 'Music', 'House', 'notes.txt'), 'x');
  await writeFile(path.join(root, 'Music', '.hidden', 'h.mp3'), 'x');
  await writeFile(path.join(root, 'Other', 'secret.mp3'), 'nope');
  return root;
}

test('audio extension and containment checks', () => {
  assert.ok(isAudioPath('x/Y.MP3'));
  assert.ok(!isAudioPath('x/y.txt'));
  const root = path.resolve('/music');
  assert.ok(isInside(path.join(root, 'a', 'b.mp3'), root));
  assert.ok(!isInside(path.join(root, '..', 'etc', 'x.mp3'), root));
  assert.ok(!isInside(path.resolve('/musicals/x.mp3'), root), 'prefix is not containment');
});

test('scanFolder finds audio recursively and skips hidden folders', async () => {
  const root = await fixture();
  try {
    const { files, truncated } = await scanFolder(path.join(root, 'Music'));
    assert.equal(truncated, false);
    assert.deepEqual(files.map((f) => f.name).sort(), ['a.mp3', 'b.FLAC', 'c.wav']);
    assert.equal(files.find((f) => f.name === 'c.wav')!.folder, path.join('House', 'Deep'));
    const capped = await scanFolder(path.join(root, 'Music'), 2);
    assert.equal(capped.truncated, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('server only serves audio from scanned folders, and only with the header', async () => {
  const root = await fixture();
  const srv = await startServer({ uiDir: root, port: 0 });
  const base = `http://localhost:${srv.port}`;
  const H = { 'X-NekoDJ': '1' };
  const q = (p: string) => encodeURIComponent(p);
  try {
    assert.equal((await fetch(`${base}/api/ping`)).status, 403, 'header required');
    const rebinding = await new Promise<number>((resolve, reject) =>
      request({ host: '127.0.0.1', port: srv.port, path: '/api/ping', headers: { ...H, Host: 'evil.example' } }, (r) => {
        r.resume();
        resolve(r.statusCode ?? 0);
      }).on('error', reject).end(),
    );
    assert.equal(rebinding, 403, 'host checked (DNS rebinding)');
    const a = path.join(root, 'Music', 'a.mp3');
    assert.equal((await fetch(`${base}/api/file?path=${q(a)}`, { headers: H })).status, 403, 'not scanned yet');

    const scan = await fetch(`${base}/api/scan?path=${q(path.join(root, 'Music'))}`, { headers: H });
    assert.equal(scan.status, 200);
    assert.equal(((await scan.json()) as { files: unknown[] }).files.length, 3);

    const file = await fetch(`${base}/api/file?path=${q(a)}`, { headers: H });
    assert.equal(file.status, 200);
    assert.equal(await file.text(), 'AAA');
    assert.equal((await fetch(`${base}/api/file?path=${q(path.join(root, 'Other', 'secret.mp3'))}`, { headers: H })).status, 403, 'outside the folder');
    assert.equal((await fetch(`${base}/api/file?path=${q(path.join(root, 'Music', 'House', 'notes.txt'))}`, { headers: H })).status, 400, 'not audio');
    assert.equal((await fetch(`${base}/api/scan?path=${q(path.join(root, 'missing'))}`, { headers: H })).status, 404);
    assert.equal((await fetch(`${base}/..%2F..%2Fetc%2Fpasswd`)).status, 403);
  } finally {
    srv.close();
    await rm(root, { recursive: true, force: true });
  }
});
