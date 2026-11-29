// The visual layer of the scanner: the CardCorpus Scanner (ONNX) in a local Python service
// (deploy/scan-service). It finds the card in the photo, matches its picture against our catalogue
// and reads the number; this module maps its decision to the scanner's shape and adds what the
// live view shows on each card (owned copies, a reference price).
import { one, fail } from './db.mjs';
import { scanCard } from './scan.mjs';
import { photoOf } from './scan-ai.mjs';

const service = () => (process.env.POKELANDIA_SCAN_SERVICE || 'http://127.0.0.1:4389').replace(/\/+$/, '');
export const matchEnabled = () => process.env.POKELANDIA_SCAN_MODEL !== 'off';

// Live view sends a few frames a second: at most 600 calls per user in 10 minutes.
const recent = new Map();
function limit(user) {
  const now = Date.now(),
    list = (recent.get(user) || []).filter((t) => t > now - 600000);
  if (list.length >= 600) fail('try_later', 429);
  list.push(now);
  recent.set(user, list);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => t > now - 600000)) recent.delete(k);
}

const owned = (user, cardId) =>
  one('SELECT coalesce(sum(h.qty),0) n FROM holdings h JOIN printings p ON p.id=h.printing_id WHERE h.user_id=? AND p.card_id=?', user, cardId).n;
const price = (cardId) =>
  one(
    `SELECT pr.amount,pr.currency FROM prices pr JOIN printings p ON p.id=pr.printing_id
     WHERE p.card_id=? AND pr.currency IN ('USD','EUR') ORDER BY pr.currency='USD' DESC,pr.observed DESC LIMIT 1`,
    cardId,
  ) || null;

export async function scanMatch(user, b, { fetchImpl = fetch } = {}) {
  if (!matchEnabled()) fail('scan_model_unavailable', 503);
  const photo = Buffer.from(photoOf(b.image), 'base64');
  limit(user);
  const started = Date.now();
  let r;
  try {
    const res = await fetchImpl(service() + '/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Crop': b.crop ? '1' : '0' },
      body: photo,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw Error('scan service HTTP ' + res.status);
    r = await res.json();
  } catch (err) {
    console.error('scan-match', err.message);
    fail('scan_model_unavailable', 503);
  }
  const ids = r.decision === 'auto' ? [r.card, ...(r.candidates || []).map(([id]) => id)] : r.decision === 'choose' ? r.choices : [];
  const candidates = [...new Set(ids)].slice(0, 8).map(scanCard).filter(Boolean);
  const card = r.decision === 'auto' ? candidates.find((c) => c.id === r.card) || null : null;
  const out = {
    status: card ? 'certain' : candidates.length ? 'choose' : 'none',
    card: card?.id || null,
    candidates: candidates.map((c) => ({ ...c, owned: owned(user, c.id), price: price(c.id) })),
    via: 'model',
    why: r.why || null,
    read: r.read?.text || null,
    quad: r.quad || null,
    sim: r.candidates?.[0]?.[1] ?? null,
    ms: Date.now() - started,
  };
  console.log('scan-match ' + JSON.stringify({ status: out.status, card: out.card, why: out.why, read: out.read, sim: out.sim, ms: out.ms, crop: !!b.crop }));
  return out;
}
