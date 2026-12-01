// Coin scanner of a Coins collection (design/SBIRKY-VRSTVY.md, kap. 9): one or two photos (obverse,
// reverse) → the vision model reads country, face value, year, mint mark, legend and motif → the
// offline coin catalogue (coins-catalogue.mjs) offers the matching types. Nothing is saved here: the
// client fills the item form and the collector confirms (rule 1). Fields the model is unsure of stay
// empty with a note (rule 2).
//
// Separate from the card scanner on purpose (Lubos, 29. 11. 2026): it runs only for a collection of
// kind 'coins', has its own route and prompt and never looks at the card catalogues, and the card
// scanner (scan-games.mjs) never sees coins. A photo of a card here gets "not a coin", not a card.
import { fail, str, one } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace, COIN_MATERIALS } from './collections.mjs';
import { photoOf, aiEnabled } from './scan-ai.mjs';
import { requireAiConsent, hasAiConsent } from './account.mjs';
import { ollamaJson } from './ollama.mjs';
import { cached } from './numista.mjs';
import { catalogue, coinView, COUNTRY, countryName, langOf } from './coins-catalogue.mjs';

const model = () => process.env.OLLAMA_COIN_MODEL || process.env.OLLAMA_VISION_MODEL || 'kimi-k3';
const SURE = 0.6;

export const COIN_SYSTEM = 'You are a careful numismatist. You only report what is visible on the coin. Reply with one JSON object and nothing else.';
export const COIN_PROMPT = `These photos show one physical coin (obverse and, if there are two photos, reverse). Return this JSON object:
{
  "is_coin": true,                 // false when the photo shows no coin (a card, a stamp, a banknote, nothing)
  "what_else": "",                 // when is_coin is false: "card", "stamp", "banknote", "medal" or "other"
  "country": "",                   // issuing country in English as written or implied by the legend ("United States", "Japan", "Germany", "Czechoslovakia")
  "country_code": "",              // ISO 3166 alpha-2 ("US", "JP", "DE"); "CS" for Czechoslovakia (ČSR, ČSSR, ČSFR)
  "denomination": null,            // the number on the coin (50 for "50 CENTS", 2 for "2 EURO", 0.25 for "QUARTER DOLLAR")
  "unit": "",                      // as written: "cent", "dollar", "EURO", "yen", "pence", "Mark", "Kč", "haléřů"…
  "year": null,                    // the year struck on the coin; null if not readable
  "mint_mark": "",                 // mint mark or mint master initials if visible
  "legend": "",                    // the text around the rim, exactly as written
  "motif": "",                     // short description of the design in English
  "material": "",                  // best guess: silver, gold, platinum, copper, brass, bronze, nickel, copper-nickel, steel, aluminium, bimetal, zinc
  "commemorative": false,          // a commemorative issue rather than a circulation coin
  "confidence": { "country": 0, "denomination": 0, "year": 0 },   // 0..1 each
  "notes": ""                      // what was hard to read, e.g. "year worn, maybe 196?"
}
Rules: never guess. If a value is not clearly readable, use null or "" and say so in notes.`;

// AI is paid per call (Lubos, 30. 11. 2026: frugal): at most 20 coin readings per collector an hour
// and 60 a day; a reading takes both photos in one call.
const recent = new Map();
function limit(user) {
  const now = Date.now();
  const list = (recent.get(user) || []).filter((t) => t > now - 864e5);
  if (list.filter((t) => t > now - 36e5).length >= 20 || list.length >= 60) fail('try_later', 429);
  list.push(now);
  recent.set(user, list);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => t > now - 864e5)) recent.delete(k);
}

const MINOR = /hal[eé]ř|halier|cent/i;
// What the model may write → the English name in COIN_MATERIALS.
const MATERIAL = { aluminum: 'aluminium', bimetallic: 'bimetal', cupronickel: 'copper-nickel', 'copper nickel': 'copper-nickel', 'cupro-nickel': 'copper-nickel' };
const MATERIAL_EN = COIN_MATERIALS.map((m) => m[0]);
const UNITS = { CZ: ['CZK', 'Kč'], CS: ['CSK', 'Kčs'], SK: ['SKK', 'Sk'] };
const EURO = new Set(Object.keys(COUNTRY).filter((c) => !['CZ', 'CS', 'SK', 'EU'].includes(c)));
const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** What the model wrote, tidied: unsure fields become null, the value goes to the main unit. */
export function tidyCoin(r) {
  if (!r || typeof r !== 'object') return null;
  const conf = r.confidence || {};
  const sure = (k) => Number(conf[k] ?? 0) >= SURE;
  const unit = String(r.unit || '').slice(0, 20);
  let value = Number(r.denomination);
  value = Number.isFinite(value) && value > 0 && sure('denomination') ? value : null;
  const code = String(r.country_code || '').toUpperCase().slice(0, 2);
  const euro = /euro/i.test(unit) || /cent/i.test(unit) && EURO.has(code);
  if (value != null && MINOR.test(unit)) value = Math.round(value) / 100;
  const year = Number(r.year);
  return {
    is_coin: r.is_coin !== false,
    what_else: r.is_coin === false ? String(r.what_else || 'other').slice(0, 20) : null,
    country: sure('country') ? String(r.country || '').slice(0, 60) || null : null,
    code: sure('country') && /^[A-Z]{2}$/.test(code) ? code : null,
    value,
    unit,
    currency: euro ? 'EUR' : UNITS[code]?.[0] || null,
    year: Number.isInteger(year) && year > 0 && year <= new Date().getFullYear() + 1 && sure('year') ? year : null,
    mint: String(r.mint_mark || '').slice(0, 40) || null,
    legend: String(r.legend || '').slice(0, 300) || null,
    motif: String(r.motif || '').slice(0, 300) || null,
    material: ((m) => (MATERIAL_EN.includes(m) ? m : MATERIAL[m] || null))(fold(r.material).trim()),
    commemorative: !!r.commemorative,
    notes: String(r.notes || '').slice(0, 300) || null,
    confidence: { country: Number(conf.country) || 0, denomination: Number(conf.denomination) || 0, year: Number(conf.year) || 0 },
  };
}

/**
 * Catalogue coins that fit what was read: same country (a €2 commemorative by its issuing country),
 * same face value, and the year when the coin carries one; the words of motif and legend rank them.
 */
export function matchCoins(read, limit_ = 6) {
  if (!read?.is_coin) return [];
  const words = new Set(fold([read.motif, read.legend].join(' ')).split(/[^a-z0-9]+/).filter((w) => w.length > 3));
  const out = [];
  for (const c of catalogue().types) {
    if (read.code && c.country !== read.code) continue;
    if (!read.code && read.currency && c.currency !== read.currency) continue;
    if (read.value != null && c.value !== read.value) continue;
    if (read.year != null && c.year != null && c.year !== read.year) continue;
    if (read.value == null && read.year == null) continue;
    const title = fold(c.title);
    let score = (read.year != null && c.year === read.year ? 3 : 0) + (read.commemorative === (c.kind === 'commemorative') ? 1 : 0);
    for (const w of words) if (title.includes(w)) score += 2;
    out.push([score, c]);
  }
  out.sort((a, b) => b[0] - a[0]);
  // The legends Numista gave for types someone opened before (cache only, no API call) rank the
  // first 30 again: the rim text read from the photo is the strongest sign which type it is.
  for (const row of out.slice(0, 30)) {
    const t = row[1].numista ? cached(row[1].numista) : null;
    if (!t) continue;
    const legend = fold([t.obverse?.lettering, t.reverse?.lettering].join(' '));
    for (const w of words) if (legend.includes(w)) row[0] += 3;
  }
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, limit_).map(([, c]) => c);
}

/**
 * The material as the collection's Material field offers it: the field's options are in the language
 * the collection was made in (Czech or English, same order as COIN_MATERIALS); anything else, English.
 */
export function materialFor(en, options) {
  if (!en) return null;
  const i = MATERIAL_EN.indexOf(en);
  if (Array.isArray(options) && i >= 0) {
    if (options.includes(en)) return en;
    const cs = COIN_MATERIALS[i][1];
    if (options.includes(cs)) return cs;
  }
  return en;
}

/** The item form's fields from what was read (only the sure ones). */
export function formFrom(read, lang = 'en', materials = null) {
  if (!read?.is_coin) return {};
  lang = langOf(lang);
  const name = read.code ? countryName(read.code, lang) : null;
  const unit = read.currency === 'EUR' ? '€' : UNITS[read.code]?.[1] || read.unit || '';
  let num = '';
  if (read.value != null) {
    try {
      num = read.value.toLocaleString(lang);
    } catch {
      num = String(read.value);
    }
  }
  const value = read.value != null ? num + (unit ? ' ' + unit : '') : '';
  return {
    title: [value, read.year, read.motif && read.commemorative ? '· ' + read.motif : ''].filter(Boolean).join(' ').slice(0, 200) || null,
    country: name && name !== read.code ? name : read.country,
    face_value: read.value,
    face_unit: read.value != null ? unit || null : null,
    year_from: read.year,
    year_to: read.year,
    f_mint: read.mint,
    f_material: materialFor(read.material, materials),
    note: [read.legend ? (lang === 'cs' ? 'Opis: ' : 'Legend: ') + read.legend : '', read.notes ? '✦ ' + read.notes : ''].filter(Boolean).join('\n') || null,
  };
}

export async function scanCoin(u, b, { fetchImpl = fetch } = {}) {
  const s = ownSpace(u, b.space);
  if (s.kind !== 'coins') fail('not_a_coin_collection', 409);
  requireAiConsent(u);
  if (!aiEnabled()) fail('ai_unavailable', 503);
  const images = [photoOf(b.front), ...(b.back ? [photoOf(b.back)] : [])];
  limit(u);
  const started = Date.now();
  let read = null;
  try {
    read = tidyCoin(
      await ollamaJson(model(), [
        { role: 'system', content: COIN_SYSTEM },
        { role: 'user', content: COIN_PROMPT, images },
      ], { fetchImpl, timeout: 40000 }),
    );
  } catch (err) {
    console.error('coin-scan', err.message);
  }
  const lang = langOf(b.lang);
  const ms = Date.now() - started;
  console.log('coin-scan ' + JSON.stringify({ ok: !!read, coin: read?.is_coin ?? null, code: read?.code ?? null, value: read?.value ?? null, year: read?.year ?? null, ms }));
  if (!read) return { status: 'failed', read: null, form: {}, candidates: [], ms };
  if (!read.is_coin) return { status: 'not_coin', read, form: {}, candidates: [], ms };
  const candidates = matchCoins(read).map((c) => coinView(c, lang));
  const field = one("SELECT options FROM space_fields WHERE space_id=? AND key='material'", s.id);
  let materials = null;
  try {
    materials = field?.options ? JSON.parse(field.options) : null;
  } catch {}
  return { status: candidates.length ? 'choose' : 'read', read, form: formFrom(read, lang, materials), candidates, ms };
}

register({
  'GET coins/scan': {
    auth: 'user',
    fn: ({ u, user }) => ({ enabled: aiEnabled() && !!user?.password && hasAiConsent(u), consent: hasAiConsent(u), member: !!user?.password }),
  },
  'POST coins/scan': { auth: 'member', fn: ({ u, b }) => scanCoin(u, { ...b, lang: str(String(b.lang || 'en'), 2) }) },
});
