// Screenreview (server/screenreview.mjs): access, upload of a run, "latest" across runs, comments and export.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-screenreview-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_SCREENREVIEW_DIR = join(dir, 'sr');
const TOKEN = 'test-screenreview-token-0123456789';
process.env.RARITYFOLIO_SCREENREVIEW_TOKEN = TOKEN;
const { screenreview } = await import('../server/screenreview.mjs');

let server, base;
before(async () => {
  server = createServer(async (req, res) => {
    if (!(await screenreview(req, res, new URL(req.url, 'http://x')))) {
      res.writeHead(418);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
const auth = { Authorization: 'Bearer ' + TOKEN };
const call = async (path, { method = 'GET', body, headers = auth, type } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...headers, ...(body !== undefined ? { 'Content-Type': type || 'application/json' } : {}) },
    body: body === undefined ? undefined : type ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const shot = (screen, device = 'mobile', extra = {}) => ({
  collection: 'pokemon', collectionName: 'Pokémon', screen, title: screen, route: '#' + screen, device, theme: 'light',
  file: device + '/' + screen + '.jpg', ...extra,
});
async function upload(run, list) {
  assert.equal((await call('/screenreview/api/runs', { method: 'POST', body: { id: run, source: 'web' } })).status, 200);
  for (const s of list)
    assert.equal((await call('/screenreview/api/runs/' + run + '/files/' + s.file, { method: 'PUT', body: JPEG, type: 'image/jpeg' })).status, 200);
  return call('/screenreview/api/runs/' + run + '/shots', { method: 'POST', body: { shots: list } });
}

test('other paths are not handled, the page and API are closed without admin or token', async () => {
  assert.equal((await call('/screenreviewx', { headers: {} })).status, 418);
  const page = await call('/screenreview', { headers: {} });
  assert.equal(page.status, 403);
  assert.match(page.text, /jen pro správce/);
  assert.equal((await call('/screenreview/api/runs', { headers: {} })).status, 403);
  assert.equal((await call('/screenreview/api/runs', { headers: { Authorization: 'Bearer wrong-token-of-the-same-size-12' } })).status, 403);
  assert.equal((await call('/screenreview/app.js', { headers: {} })).status, 200);
  assert.equal((await call('/screenreview', {})).status, 200);
});

test('a run uploads, and "latest" takes the newest picture of every screen', async () => {
  const r1 = await upload('20261101-0900-web', [shot('dashboard'), shot('collection')]);
  assert.equal(r1.json.count, 2);
  await new Promise((r) => setTimeout(r, 5));
  await upload('20261102-0900-web', [shot('dashboard')]);
  const latest = (await call('/screenreview/api/shots')).json.shots;
  assert.deepEqual(latest.map((s) => s.key + '@' + s.run).sort(), [
    'pokemon/collection/mobile/light@20261101-0900-web',
    'pokemon/dashboard/mobile/light@20261102-0900-web',
  ]);
  const img = await fetch(base + '/screenreview/img/20261102-0900-web/mobile/dashboard.jpg', { headers: auth });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal((await call('/screenreview/api/runs')).json.runs.length, 2);
});

test('bad names, missing pictures and non-images are refused', async () => {
  await call('/screenreview/api/runs', { method: 'POST', body: { id: 'bad-run' } });
  assert.equal((await call('/screenreview/api/runs/bad-run/files/mobile/x.jpg', { method: 'PUT', body: Buffer.from('hello'), type: 'image/jpeg' })).status, 400);
  assert.equal((await call('/screenreview/api/runs/bad-run/files/mobile/..%2Fx.jpg', { method: 'PUT', body: JPEG, type: 'image/jpeg' })).status, 404);
  assert.equal((await call('/screenreview/api/runs/bad-run/files/watch/x.jpg', { method: 'PUT', body: JPEG, type: 'image/jpeg' })).status, 400);
  assert.equal((await call('/screenreview/api/runs/bad-run/shots', { method: 'POST', body: { shots: [shot('nothing')] } })).status, 400);
  assert.equal((await call('/screenreview/api/runs/bad-run/shots', { method: 'POST', body: { shots: [shot('x', 'mobile', { file: 'desktop/x.jpg' })] } })).status, 400);
  assert.equal((await call('/screenreview/img/..%2F..%2Fdb.sqlite/mobile/x.jpg')).status, 404);
  assert.equal((await call('/screenreview/api/runs/bad-run/delete', { method: 'POST', body: {} })).status, 200);
  assert.ok(!existsSync(join(dir, 'sr', 'runs', 'bad-run')));
});

test('comments: add, mark fixed with a note, export for threads', async () => {
  const c = (await call('/screenreview/api/comments', { method: 'POST', body: { key: 'pokemon/dashboard/mobile/light', run: '20261102-0900-web', text: 'Nadpis je useknutý', author: 'review' } })).json;
  assert.equal(c.status, 'open');
  assert.equal(c.route, '#dashboard');
  assert.equal(c.author, 'review');
  assert.equal((await call('/screenreview/api/comments', { method: 'POST', body: { key: 'bad', text: 'x' } })).status, 400);
  const md = await call('/screenreview/api/export');
  assert.match(md.text, new RegExp(c.id));
  assert.match(md.text, /Nadpis je useknutý/);
  assert.match(md.text, /img\/20261102-0900-web\/mobile\/dashboard\.jpg/);
  const fixed = (await call('/screenreview/api/comments/' + c.id, { method: 'POST', body: { status: 'fixed', note: 'PR #50' } })).json;
  assert.equal(fixed.status, 'fixed');
  assert.ok(fixed.resolvedAt);
  assert.equal((await call('/screenreview/api/export?format=json')).json.count, 0);
  const all = (await call('/screenreview/api/export?format=json&status=all')).json;
  assert.equal(all.comments[0].note, 'PR #50');
  assert.equal(all.comments[0].device, 'mobile');
  assert.equal((await call('/screenreview/api/comments/' + c.id, { method: 'POST', body: { status: 'done' } })).status, 400);
  assert.equal((await call('/screenreview/api/comments/' + c.id + '/delete', { method: 'POST', body: {} })).status, 200);
  assert.equal((await call('/screenreview/api/comments')).json.comments.length, 0);
});
