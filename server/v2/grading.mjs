// P6 · grading: PSA certificate lookup (public API, cached, with daily quotas), matching the
// certificate to the catalogue, and the data for the "is grading worth it?" calculator.
import { env } from '../env.mjs';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { one, all, run, str, fail, root, transaction } from '../db.mjs';
import { profile } from '../auth.mjs';
import { register } from './routes.mjs';
import { convert } from './value.mjs';
import {
  ebayEnabled,
  ebayStatus,
  saveEbayCreds,
  cachedGradedMarket,
  fetchGradedMarket,
} from '../ebay.mjs';

/* ---------- Price list ---------- */
let prices = null;
export function gradingPrices() {
  const path = join(env('DATA') || root + 'data', 'grading-prices.json');
  const mtime = existsSync(path) ? statSync(path).mtimeMs : 0;
  if (prices?.path === path && prices.mtime === mtime) return prices.data;
  const data = mtime ? JSON.parse(readFileSync(path, 'utf8')) : { services: [] };
  for (const s of data.services) {
    if (!/^[a-z0-9-]+$/.test(s.id) || !(s.price > 0) || !['EUR', 'USD', 'CZK', 'GBP'].includes(s.currency) || !s.sources?.length)
      throw new Error('grading-prices.json: ' + s.id);
    if (s.currency === 'GBP' && !(data.fx?.GBP?.rate > 0)) throw new Error('grading-prices.json: GBP rate missing');
  }
  prices = { path, mtime, data };
  return data;
}
/** Converts to CZK/EUR/USD; GBP goes through the ČNB rate stored with the price list. */
function money(amount, currency, to) {
  if (amount == null) return null;
  if (currency === 'GBP') return convert(amount * gradingPrices().fx.GBP.rate, 'CZK', to);
  return convert(amount, currency, to);
}
const round = (n) => (n == null ? null : Math.round(n * 100) / 100);

/** Latest market reference of one printing: TCGplayer USD first, then Cardmarket EUR. */
function reference(printing) {
  return one(
    `SELECT amount,currency,observed,source FROM prices WHERE printing_id=? AND currency IN ('USD','EUR')
     ORDER BY currency='USD' DESC,observed DESC,id DESC LIMIT 1`,
    printing,
  );
}

function gradingInfo(u, q) {
  const currency = q.currency === 'EUR' ? 'EUR' : 'CZK';
  const list = gradingPrices();
  const services = list.services.map((s) => ({
    ...s,
    value: round(money(s.price, s.currency, currency)),
    max: s.max_value ? round(money(s.max_value, s.currency, currency)) : null,
    shippingValue: s.shipping ? round(money(s.shipping.amount, s.shipping.currency, currency)) : null,
  }));
  let card = null;
  if (q.card) {
    const c = one('SELECT c.id,c.name,c.number,c.rarity,c.image,s.code,s.name set_name,s.released FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.id=?', str(q.card, 200));
    if (!c) fail('card_not_found', 404);
    const held = new Map(all('SELECT printing_id,sum(qty) n FROM holdings WHERE user_id=? GROUP BY printing_id', u).map((r) => [r.printing_id, r.n]));
    const conditions = all(
      'SELECT printing_id,condition,count(*) n FROM copies WHERE user_id=? AND removed IS NULL AND condition IS NOT NULL AND printing_id IN (SELECT id FROM printings WHERE card_id=?) GROUP BY printing_id,condition',
      u,
      c.id,
    );
    card = {
      ...c,
      printings: all('SELECT id,variant,edition FROM printings WHERE card_id=? ORDER BY variant,edition', c.id).map((p) => {
        const ref = reference(p.id);
        return {
          ...p,
          owned: held.get(p.id) || 0,
          conditions: conditions.filter((x) => x.printing_id === p.id).map(({ condition, n }) => ({ condition, n })),
          ref: ref || null,
          value: ref ? round(money(ref.amount, ref.currency, currency)) : null,
        };
      }),
    };
  }
  let ebay = { enabled: ebayEnabled(), source: null, grades: {} };
  if (card) {
    const cached = cachedGradedMarket(card.id, currency, 'PSA');
    if (cached) ebay = { enabled: ebayEnabled(), ...cached };
  }
  return { currency, checked: list.checked, gbp: list.fx?.GBP || null, services, card, ebay };
}

/* ---------- PSA certificate lookup ---------- */
export const LIMITS = { total: 90, user: 10 }; // PSA free plan: 100 calls a day
/** How lookups leave the server; tests swap it for a fake PSA. */
export const psaTransport = { fetch: (url, init) => fetch(url, init) };
const today = () => new Date().toISOString().slice(0, 10);
function token() {
  return process.env.PSA_TOKEN || one("SELECT value FROM meta WHERE key='psa-token'")?.value || '';
}
function quota(u) {
  const day = today();
  const used = (scope) => one('SELECT used FROM api_quota WHERE day=? AND scope=?', day, scope)?.used || 0;
  const total = used('psa'),
    mine = used('psa:' + u);
  return { day, total, mine, left: Math.max(0, Math.min(LIMITS.total - total, LIMITS.user - mine)) };
}
/** Spends one call of the daily budget, or fails when the user or the site is out of calls. */
function spend(u) {
  return transaction(() => {
    const q = quota(u);
    if (q.mine >= LIMITS.user) fail('quota_user', 429);
    if (q.total >= LIMITS.total) fail('quota_total', 429);
    for (const scope of ['psa', 'psa:' + u])
      run('INSERT INTO api_quota(day,scope,used) VALUES(?,?,1) ON CONFLICT(day,scope) DO UPDATE SET used=used+1', q.day, scope);
  });
}

/** PSA answer → the fields the app uses. Field names follow the public API; all are optional. */
export function normalisePsa(cert, body) {
  const c = body?.PSACert || body?.psaCert || body || {};
  const text = String(c.CardGrade || c.GradeDescription || '').trim();
  const number = text.match(/(\d{1,2}(?:\.5)?)(?!.*\d)/);
  return {
    cert,
    year: c.Year ? String(c.Year) : null,
    brand: c.Brand || null,
    category: c.Category || null,
    number: c.CardNumber ? String(c.CardNumber) : null,
    subject: c.Subject || null,
    variety: c.Variety || null,
    grade: number ? number[1] : /AUTH/i.test(text) ? 'A' : text || null,
    gradeText: text || null,
    label: c.LabelType || null,
    population: Number.isFinite(Number(c.TotalPopulation)) ? Number(c.TotalPopulation) : null,
    populationHigher: Number.isFinite(Number(c.PopulationHigher)) ? Number(c.PopulationHigher) : null,
  };
}

const norm = (s) =>
  String(s || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
const NOISE = new Set(['HOLO', 'REV', 'REVERSE', 'FA', 'FULL', 'ART', 'SECRET', 'ALT', 'ALTERNATE', 'SPECIAL', 'ILLUSTRATION', 'RARE', 'PROMO', 'POKEMON', 'TCG', 'GAME', 'CARDS', 'THE', 'AND']);
const tokens = (s) => norm(s).split(' ').filter((w) => w && !NOISE.has(w));
// Mechanic suffixes alone never make two names the same card.
const MECHANIC = new Set(['V', 'VSTAR', 'VMAX', 'VUNION', 'EX', 'GX', 'LV', 'X', 'BREAK', 'PRIME', 'LEGEND', 'STAR', 'DELTA', 'TAG', 'TEAM', 'MEGA', 'M']);
const plainNumber = (n) => String(n || '').split('/')[0].trim().replace(/^0+(?=\w)/, '').toLowerCase();

/** Catalogue cards that fit a PSA label, best first, with the printing the label suggests. */
export function candidates(u, info, limit = 6) {
  const number = plainNumber(info.number);
  const subject = tokens(info.subject);
  if (!subject.length) return [];
  let rows = number
    ? all(
        `SELECT c.id,c.name,c.number,c.image,c.set_id,s.code,s.name set_name,s.released FROM cards c JOIN sets s ON s.id=c.set_id
         WHERE lower(ltrim(c.number,'0'))=?`,
        number,
      )
    : [];
  if (!rows.length)
    rows = all(
      `SELECT c.id,c.name,c.number,c.image,c.set_id,s.code,s.name set_name,s.released FROM cards c JOIN sets s ON s.id=c.set_id
       WHERE instr(upper(c.name),?)>0 LIMIT 400`,
      subject[0],
    );
  const brand = new Set(tokens(info.brand));
  const year = Number(info.year) || 0;
  const scored = rows
    .map((c) => {
      const name = tokens(c.name);
      const hit = name.filter((w) => subject.includes(w)).length;
      if (!name.some((w) => !MECHANIC.has(w) && subject.includes(w))) return null;
      const setHit = tokens(c.set_name).filter((w) => brand.has(w)).length;
      const released = Number(String(c.released || '').slice(0, 4)) || 0;
      const score = hit / Math.max(name.length, subject.length) + 0.25 * setHit + (year && released === year ? 0.3 : 0) + (plainNumber(c.number) === number ? 0.2 : 0);
      return { ...c, score: Math.round(score * 100) / 100 };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || String(b.released).localeCompare(String(a.released)))
    .slice(0, limit);
  if (!scored.length) return [];
  const held = new Map(all('SELECT printing_id,sum(qty) n FROM holdings WHERE user_id=? GROUP BY printing_id', u).map((r) => [r.printing_id, r.n]));
  const graded = new Map(all('SELECT printing_id,count(*) n FROM grades WHERE user_id=? GROUP BY printing_id', u).map((r) => [r.printing_id, r.n]));
  const variety = norm(info.variety);
  const wantFirst = /\b1ST\b|FIRST ED/.test(variety);
  const wantReverse = /\bREV/.test(variety) || /\bREV/.test(norm(info.subject));
  return scored.map((c) => {
    const printings = all('SELECT id,variant,edition FROM printings WHERE card_id=? ORDER BY variant,edition', c.id).map((p) => ({
      ...p,
      owned: held.get(p.id) || 0,
      graded: graded.get(p.id) || 0,
    }));
    const fits = (p) => {
      const v = norm(p.variant + ' ' + (p.edition || ''));
      return (wantFirst === /\b1ST\b|FIRST/.test(v) ? 2 : 0) + (wantReverse === /REVERSE/.test(v) ? 1 : 0) + (p.owned > p.graded ? 0.5 : 0);
    };
    const suggested = [...printings].sort((a, b) => fits(b) - fits(a))[0]?.id || null;
    return { ...c, printings, suggested };
  });
}

async function lookup(u, rawCert) {
  const cert = String(rawCert || '').replace(/\s+/g, '');
  if (!/^\d{5,12}$/.test(cert)) fail('invalid_cert');
  const verify = 'https://www.psacard.com/cert/' + cert;
  const cached = one(
    "SELECT status,data,fetched FROM psa_certs WHERE cert=? AND fetched>=datetime('now',CASE status WHEN 'ok' THEN '-30 days' ELSE '-1 day' END)",
    cert,
  );
  let info = null,
    fetched = null;
  if (cached) {
    if (cached.status === 'not_found') return { cert, found: false, verify, cached: true, quota: quota(u) };
    info = JSON.parse(cached.data);
    fetched = cached.fetched;
  } else {
    const key = token();
    if (!key) return { cert, available: false, verify, quota: quota(u) };
    spend(u);
    let res, body;
    try {
      res = await psaTransport.fetch('https://api.psacard.com/publicapi/cert/GetByCertNumber/' + cert, {
        headers: { Authorization: 'bearer ' + key, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      body = await res.json().catch(() => null);
    } catch {
      fail('psa_unavailable', 503);
    }
    if (!res.ok || !body) fail('psa_unavailable', 503);
    if (body.IsValidRequest === false) fail('invalid_cert');
    if (/no data/i.test(body.ServerMessage || '') || !(body.PSACert || body.psaCert)) {
      run("INSERT INTO psa_certs(cert,status,data) VALUES(?,'not_found',NULL) ON CONFLICT(cert) DO UPDATE SET status='not_found',data=NULL,fetched=CURRENT_TIMESTAMP", cert);
      return { cert, found: false, verify, quota: quota(u) };
    }
    info = normalisePsa(cert, body);
    run("INSERT INTO psa_certs(cert,status,data) VALUES(?,'ok',?) ON CONFLICT(cert) DO UPDATE SET status='ok',data=excluded.data,fetched=CURRENT_TIMESTAMP", cert, JSON.stringify(info));
    fetched = one('SELECT fetched FROM psa_certs WHERE cert=?', cert).fetched;
  }
  const saved = one("SELECT g.id,g.printing_id FROM grades g WHERE g.user_id=? AND g.company='PSA' AND g.certificate=?", u, cert);
  return { cert, found: true, available: true, verify, fetched, cached: !!cached, info, saved: saved || null, candidates: candidates(u, info), quota: quota(u) };
}

function status(u, user) {
  const admin = !!(user && profile(user).admin);
  const t = token();
  return {
    available: !!t,
    limits: LIMITS,
    quota: quota(u),
    // Admins see whether a key is set (and its source), never the key itself.
    token: admin ? { set: !!t, source: process.env.PSA_TOKEN ? 'env' : t ? 'app' : null, hint: t ? '…' + t.slice(-4) : null } : undefined,
  };
}

register({
  'GET grading': { auth: 'user', fn: ({ u, q }) => gradingInfo(u, q) },
  'GET psa-status': { auth: 'user', fn: ({ u, user }) => status(u, user) },
  'GET psa-cert': { auth: 'user', fn: ({ u, q }) => lookup(u, q.cert) },
  'POST psa-token': {
    auth: 'admin',
    fn: ({ u, b, user }) => {
      const value = b.token == null ? '' : String(b.token).trim();
      if (value && (value.length < 20 || value.length > 4000 || /\s/.test(value))) fail('invalid_token');
      if (value) run("INSERT INTO meta(key,value) VALUES('psa-token',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", value);
      else run("DELETE FROM meta WHERE key='psa-token'");
      return status(u, user);
    },
  },
  'GET ebay-status': {
    auth: 'user',
    fn: ({ u, user }) => ebayStatus(u, !!(user && profile(user).admin)),
  },
  'POST ebay-creds': {
    auth: 'admin',
    fn: ({ u, b, user }) => {
      saveEbayCreds({ clientId: b.clientId, clientSecret: b.clientSecret, env: b.env });
      return ebayStatus(u, !!(user && profile(user).admin));
    },
  },
  'GET ebay-graded': {
    auth: 'user',
    fn: async ({ u, q }) => {
      const currency = q.currency === 'EUR' ? 'EUR' : q.currency === 'USD' ? 'USD' : 'CZK';
      const grader = String(q.grader || 'PSA').toUpperCase();
      const card = one(
        'SELECT c.id,c.name,c.number,c.rarity,s.code,s.name set_name,s.released FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.id=?',
        str(q.card || '', 200),
      );
      if (!card) fail('card_not_found', 404);
      return fetchGradedMarket(card, {
        u,
        grader,
        currency,
        force: q.refresh === '1' || q.refresh === 'true',
      });
    },
  },
});
