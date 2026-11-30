#!/usr/bin/env node
// Uploads a run written by screenreview-capture.mjs or screenreview-ios.mjs (a folder with
// manifest.json and the pictures) to a Rarityfolio server's /screenreview.
//
//   RARITYFOLIO_SCREENREVIEW_TOKEN=… node scripts/screenreview-upload.mjs runtime/screenreview/<run> \
//     --to=https://rarityfolio.promptstudio3000.com
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function uploadRun(dir, { to, token }) {
  if (!token) throw new Error('Chybí token: RARITYFOLIO_SCREENREVIEW_TOKEN nebo --token');
  const base = String(to).replace(/\/+$/, '') + '/screenreview/api/';
  const auth = { Authorization: 'Bearer ' + token };
  const call = async (path, opts) => {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(base + path, { ...opts, headers: { ...auth, ...opts.headers } }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
      if (res.ok) return res.json();
      if (attempt >= 3 || (res.status >= 400 && res.status < 500)) throw new Error(path + ': ' + res.status + ' ' + (await res.text()));
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  };
  const json = (path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const { id } = await json('runs', { id: m.id, source: m.source, label: m.label, commit: m.commit, base: m.base });
  const done = [];
  for (const s of m.shots) {
    if (s.failed && !s.failedPicture) {
      done.push(s);
      continue;
    }
    const [device, name] = s.file.split('/');
    await call('runs/' + id + '/files/' + device + '/' + name, {
      method: 'PUT',
      headers: { 'Content-Type': name.endsWith('.png') ? 'image/png' : 'image/jpeg' },
      body: readFileSync(join(dir, s.file)),
    });
    done.push(s);
  }
  let count = 0;
  for (let i = 0; i < done.length; i += 200) count = (await json('runs/' + id + '/shots', { shots: done.slice(i, i + 200) })).count;
  return { id, count };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => process.argv.find((a) => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=') ?? fallback;
  const dir = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!dir) {
    console.error('Použití: node scripts/screenreview-upload.mjs <složka sady> --to=https://… [--token=…]');
    process.exit(2);
  }
  const r = await uploadRun(resolve(dir), { to: arg('to', 'https://rarityfolio.promptstudio3000.com'), token: arg('token', process.env.RARITYFOLIO_SCREENREVIEW_TOKEN || '') });
  console.log('Nahráno', r.count, 'snímků, sada', r.id);
}
