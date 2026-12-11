// On-device models delivered by the Spacesnaiper SDK (decision of 11. 12. 2026: Rarityfolio is connected to
// Spacesnaiper as a library, never as a second app). A better card detector is published once on Spacesnaiper
// (GET <SPACESNAIPER_URL>/v1/sdk/models/<name>) and every Rarityfolio picks it up here without a new release.
//
// The server, not the browser, fetches the model: the page's CSP keeps connect-src at 'self', the phone app
// loads the same page, and one download serves every visitor. A model is taken only when its manifest names a
// format this code decodes (QuadDet v1 for the card detector) and the downloaded bytes match the manifest's
// size and SHA-256. Until then, or when Spacesnaiper is unreachable, the bundled file in public/assets/scan
// answers as before. RARITYFOLIO_SDK_MODELS=off turns the sync off.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from './env.mjs';
import { mediaDirs } from './db-file.mjs';

const service = () => (env('SPACESNAIPER_URL') || 'https://spacesnaiper.promptstudio3000.com').replace(/\/+$/, '');

/** The models this build can run, with the bundled fallback and the output format its decoder expects. */
export const SDK_MODELS = {
  'card-quad-detector': { bundled: '/assets/scan/detector-ft4.onnx', format: 'quaddet-v1', maxBytes: 64 * 1024 * 1024 },
};
const SHA = /^[0-9a-f]{64}$/;
export const modelDir = () => join(mediaDirs().media, 'sdk-models');
export const modelPath = (sha) => join(modelDir(), sha + '.onnx');

function readCurrent(name, dir = modelDir()) {
  try {
    const c = JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
    return SHA.test(c?.sha256) && existsSync(join(dir, c.sha256 + '.onnx')) ? c : null;
  } catch {
    return null;
  }
}

/** What the scanner should load: the synced model from Spacesnaiper, or the bundled one. */
export function currentModel(name, dir = modelDir()) {
  const spec = SDK_MODELS[name];
  if (!spec) return null;
  const c = readCurrent(name, dir);
  return c
    ? { name, source: 'spacesnaiper', version: c.version, sha256: c.sha256, format: c.format, url: `/sdk-models/${c.sha256}.onnx` }
    : { name, source: 'bundled', version: null, sha256: null, format: spec.format, url: spec.bundled };
}

/** Checks Spacesnaiper for a newer model and keeps it when it is valid. Returns what changed. */
export async function syncModel(name, { fetchImpl = fetch, dir = modelDir(), base = service() } = {}) {
  const spec = SDK_MODELS[name];
  if (!spec) throw Error('unknown model ' + name);
  const res = await fetchImpl(`${base}/v1/sdk/models/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json' } });
  if (res.status === 404) return { name, changed: false, reason: 'not_published' };
  if (!res.ok) throw Error(`manifest HTTP ${res.status}`);
  const m = await res.json();
  if (m?.format !== spec.format) return { name, changed: false, reason: 'format' };
  const sha = String(m.sha256 || '').toLowerCase(), size = Number(m.size);
  if (!SHA.test(sha) || !Number.isSafeInteger(size) || size <= 0 || size > spec.maxBytes) throw Error('bad manifest');
  const now = readCurrent(name, dir);
  if (now?.sha256 === sha) return { name, changed: false, reason: 'current', version: now.version };
  // The file comes from Spacesnaiper only: a manifest pointing elsewhere is refused.
  const url = new URL(String(m.url || `/v1/sdk/models/${encodeURIComponent(name)}/file`), base + '/');
  if (url.origin !== new URL(base).origin) throw Error('model outside Spacesnaiper');
  const file = await fetchImpl(url.href, { signal: AbortSignal.timeout(5 * 60000) });
  if (!file.ok) throw Error(`model HTTP ${file.status}`);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha) throw Error('model checksum');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, sha + '.onnx');
  writeFileSync(target + '.part', bytes);
  renameSync(target + '.part', target);
  const record = { name, version: String(m.version || '').slice(0, 40), sha256: sha, size, format: spec.format, syncedAt: new Date().toISOString() };
  writeFileSync(join(dir, name + '.json.part'), JSON.stringify(record, null, 2));
  renameSync(join(dir, name + '.json.part'), join(dir, name + '.json'));
  return { name, changed: true, version: record.version, previous: now?.version ?? null };
}

export async function syncAll(opts) {
  const out = [];
  for (const name of Object.keys(SDK_MODELS)) {
    try {
      out.push(await syncModel(name, opts));
    } catch (e) {
      out.push({ name, changed: false, error: e.message });
    }
  }
  return out;
}

/** In production: at start and every six hours. */
export function scheduleModelSync() {
  if (env('SDK_MODELS') === 'off') return;
  const tick = () =>
    syncAll()
      .then((r) => r.filter((x) => x.changed || x.error).forEach((x) => console.log('[sdk-models]', JSON.stringify(x))))
      .catch((e) => console.error('[sdk-models]', e.message));
  setTimeout(tick, 20000).unref();
  setInterval(tick, 6 * 3600 * 1000).unref();
}
