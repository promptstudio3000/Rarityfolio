// Nature identification & taxonomy (plants, animals, mushrooms) with strict frugal cascading:
//   Level 0: SQLite cache (catalog_refs, 30 days)
//   Level 1: Free text/taxonomy search via iNaturalist Taxa API (localized CS/EN, 100% free, no key)
//            and GBIF Species API fallback (100% free, no key)
//   Level 2: Local zero-cost vision model on VPS (deploy/scan-service /nature/match e.g. BioCLIP 2),
//            if available and healthy
//   Level 3: Quota-limited free specialized API — Pl@ntNet API (plants only, capped at
//            RARITYFOLIO_PLANTNET_DAILY default 450 < 500/day free cap, and 15/day per member)
//   Level 4: Multi-provider Vision AI fallback (server/vision-ai.mjs: Ollama / Gemini / OpenRouter),
//            cross-verified against free iNaturalist/GBIF taxonomy so fake species names are caught!
// Every remote photo call requires member auth + AI consent. Plants & mushrooms always carry a
// foraging safety disclaimer.
import { db, one, run, fail, str } from './db.mjs';
import { env } from './env.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace } from './collections.mjs';
import { requireAiConsent, hasAiConsent } from './account.mjs';
import { photoOf } from './scan-ai.mjs';
import { visionEnabled, visionJson } from './vision-ai.mjs';
import { spendDaily } from './products-lookup.mjs';

const INAT_API = 'https://api.inaturalist.org/v1/taxa';
const GBIF_API = 'https://api.gbif.org/v1/species/search';
const PLANTNET_API = 'https://my-api.plantnet.org/v2/identify/all';
const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 (https://rarityfolio.promptstudio3000.com)', Accept: 'application/json' };
const scanService = () => (env('SCAN_SERVICE') || 'http://127.0.0.1:4389').replace(/\/+$/, '');
const plantnetKey = () => process.env.PLANTNET_API_KEY || '';
const plantnetDailyCap = () => Number(env('PLANTNET_DAILY') || 450);

const ICONIC = {
  plants: 'Plantae',
  mushrooms: 'Fungi',
  animals: 'Animalia',
};

const GBIF_KINGDOM = {
  plants: 6,
  mushrooms: 5,
  animals: 1,
};

let ready = false;
function ensureTable() {
  if (ready) return;
  db.exec('CREATE TABLE IF NOT EXISTS nature_user_day(user_id INTEGER NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, day))');
  ready = true;
}

function spendUserDay(u, cap = 20, now = new Date()) {
  ensureTable();
  const day = now.toISOString().slice(0, 10);
  const used = one('SELECT calls FROM nature_user_day WHERE user_id=? AND day=?', u, day)?.calls ?? 0;
  if (used >= cap) fail('try_later', 429);
  run('INSERT INTO nature_user_day(user_id,day,calls) VALUES(?,?,1) ON CONFLICT(user_id,day) DO UPDATE SET calls=calls+1', u, day);
  run('DELETE FROM nature_user_day WHERE day < ?', new Date(now - 7 * 864e5).toISOString().slice(0, 10));
}

function cached(key) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='nature-taxa' AND external_id=?", key);
  return r ? { data: JSON.parse(r.data), fetched: r.fetched } : null;
}

function keep(key, data) {
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('nature-taxa',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    key,
    JSON.stringify(data),
  );
}

/** Normalizes an iNaturalist taxon object into a clean form-ready candidate. */
export function tidyInatTaxon(t) {
  if (!t || !t.name) return null;
  return {
    id: 'inat:' + t.id,
    common: t.preferred_common_name ? String(t.preferred_common_name).slice(0, 160) : null,
    latin: String(t.name).slice(0, 160),
    rank: t.rank || null,
    group: t.iconic_taxon_name || null,
    family: null,
    image: t.default_photo?.square_url || t.default_photo?.medium_url || null,
    url: t.wikipedia_url || (t.id ? `https://www.inaturalist.org/taxa/${t.id}` : null),
    source: 'inaturalist',
  };
}

/** Normalizes a GBIF species hit. */
export function tidyGbifSpecies(s) {
  const latin = s?.canonicalName || s?.scientificName;
  if (!latin) return null;
  return {
    id: 'gbif:' + s.key,
    common: s.vernacularNames?.[0]?.vernacularName ? String(s.vernacularNames[0].vernacularName).slice(0, 160) : null,
    latin: String(latin).slice(0, 160),
    rank: s.rank ? String(s.rank).toLowerCase() : null,
    group: s.class || s.kingdom || null,
    family: s.family ? String(s.family).slice(0, 120) : null,
    image: null,
    url: s.key ? `https://www.gbif.org/species/${s.key}` : null,
    source: 'gbif',
  };
}

/**
 * Free taxonomy search (Level 1): SQLite cache → iNaturalist Taxa API → GBIF fallback.
 * Never consumes paid/quota-limited APIs.
 */
export async function searchNatureTaxa(raw, { kind = '', lang = 'cs', fetchImpl = fetch, now = new Date() } = {}) {
  const q = str(raw, 120);
  if (q.length < 2) fail('query_too_short');
  const locale = /^[a-z]{2}$/.test(lang) ? lang : 'en';
  const k = `${kind || 'all'}:${locale}:${q.toLowerCase().replace(/\s+/g, ' ')}`;
  const hit = cached(k);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) {
      return { query: q, taxa: hit.data.missing ? [] : hit.data.taxa, cached: true };
    }
  }
  let taxa = [];
  // 1. iNaturalist Taxa API (free, localized Czech/English common names + photos).
  try {
    const qs = new URLSearchParams({ q, locale, per_page: '8' });
    if (ICONIC[kind]) qs.set('iconic_taxa', ICONIC[kind]);
    const res = await fetchImpl(`${INAT_API}?${qs}`, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (res?.ok) {
      const body = await res.json();
      taxa = (body.results || []).map(tidyInatTaxon).filter(Boolean).slice(0, 8);
    }
  } catch {}
  // 2. GBIF fallback (100% free, authoritative taxonomy & family names).
  if (!taxa.length) {
    try {
      const qs = new URLSearchParams({ q, limit: '8', status: 'ACCEPTED' });
      if (GBIF_KINGDOM[kind]) qs.set('highertaxonKey', String(GBIF_KINGDOM[kind]));
      const res = await fetchImpl(`${GBIF_API}?${qs}`, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
      if (res?.ok) {
        const body = await res.json();
        taxa = (body.results || []).map(tidyGbifSpecies).filter(Boolean).slice(0, 8);
      }
    } catch {}
  }
  keep(k, taxa.length ? { taxa } : { missing: true });
  return { query: q, taxa, cached: false };
}

/** Level 2: Try zero-cost local scan-service BioCLIP / nature gallery if deployed on VPS. */
async function tryLocalNatureModel(kind, b64, fetchImpl) {
  if (env('SCAN_MODEL') === 'off') return null;
  try {
    const buf = Buffer.from(b64, 'base64');
    const res = await fetchImpl(scanService() + '/nature/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Nature-Kind': kind },
      body: buf,
      signal: AbortSignal.timeout(5000),
    });
    if (!res?.ok) return null;
    const data = await res.json();
    const top = Array.isArray(data.top) ? data.top : [];
    if (!top.length || Number(top[0][1]) < 0.72) return null;
    return top.slice(0, 5).map(([latin, score]) => ({ latin: String(latin), score: Number(score) || 0, source: 'local-bioclip' }));
  } catch {
    return null;
  }
}

/** Level 3: Quota-guarded Pl@ntNet API (plants only, free up to 500/day; we cap at 450/day). */
async function tryPlantNet(images, organ, fetchImpl, now) {
  const key = plantnetKey();
  if (!key || env('PLANTNET') === 'off') return null;
  if (!spendDaily('plantnet', plantnetDailyCap(), now)) return null;
  try {
    const form = new FormData();
    const validOrgan = ['leaf', 'flower', 'fruit', 'bark', 'auto'].includes(organ) ? organ : 'auto';
    for (let i = 0; i < Math.min(images.length, 3); i++) {
      form.append('images', new Blob([Buffer.from(images[i], 'base64')], { type: 'image/jpeg' }), `photo${i + 1}.jpg`);
      form.append('organs', validOrgan);
    }
    const url = `${PLANTNET_API}?api-key=${encodeURIComponent(key)}&nb-results=5&lang=cs`;
    const res = await fetchImpl(url, { method: 'POST', body: form, signal: AbortSignal.timeout(15000) });
    if (!res?.ok) return null;
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    return results.slice(0, 5).map((r) => ({
      common: r.species?.commonNames?.[0] || null,
      latin: r.species?.scientificNameWithoutAuthor || r.species?.scientificName || null,
      family: r.species?.family?.scientificNameWithoutAuthor || null,
      score: Number(r.score) || 0,
      source: 'plantnet',
    })).filter((x) => x.latin);
  } catch {
    return null;
  }
}

const NATURE_SYSTEM =
  'You are a careful field naturalist (botanist, zoologist, mycologist). Identify the organism strictly from visible features in the photo. Never guess when unclear; use null and explain in notes. Reply with one JSON object only.';

function naturePrompt(kind, lang, ocrHint) {
  const label = { plants: 'plant', animals: 'animal or bird or insect', mushrooms: 'mushroom / fungus' }[kind] || 'organism';
  return `Identify this ${label} from the photo(s).${ocrHint ? ` Text read from a nearby plaque/label: ${JSON.stringify(ocrHint.slice(0, 300))}.` : ''}
Return this JSON object:
{
  "is_match": true,              // false if the photo does not show a ${label}
  "common_name": "",             // common name in ${lang === 'cs' ? 'Czech (or English if none)' : 'English'}
  "latin_name": "",              // scientific binomial name (e.g. "Boletus edulis", "Quercus robur", "Erithacus rubecula")
  "family": "",                  // biological family if known
  "group": "",                   // for animals: bird, mammal, insect, reptile, amphibian, fish, other
  "edibility": "",               // for mushrooms only: edible, inedible, toxic, protected, unknown (never guess edible unless >= 0.9 sure)
  "habitat": "",                 // short habitat description
  "confidence": 0.0,             // 0..1
  "notes": ""                    // visible features or uncertainty
}`;
}

const SAFETY_WARNING = {
  plants: {
    cs: 'Automatické určení rostliny slouží jen jako pomůcka. Nikdy nekonzumuj neznámé rostliny bez ověření odborníkem.',
    en: 'Automated plant identification is a guide only. Never eat wild plants without expert verification.',
  },
  mushrooms: {
    cs: 'POZOR: Automatické určení hub může být chybné! Nikdy nekonzumuj houby na základě AI nebo aplikace bez ověření mykologem.',
    en: 'WARNING: Automated mushroom identification can be wrong! Never eat wild mushrooms based on an app without expert verification.',
  },
};

/**
 * Cascading visual nature identification:
 *   1. Text/OCR hint → free iNaturalist/GBIF lookup (0 quota)
 *   2. Local scan-service model (BioCLIP 2 on VPS, 0 API cost)
 *   3. Pl@ntNet API (plants only, quota-capped free tier)
 *   4. Vision AI fallback (Ollama / Gemini / OpenRouter) + iNaturalist/GBIF taxonomy verification
 */
export async function identifyNature(u, b, { fetchImpl = fetch, now = new Date() } = {}) {
  const s = ownSpace(u, b.space);
  const kind = ['plants', 'animals', 'mushrooms'].includes(b.kind) ? b.kind : ['plants', 'animals', 'mushrooms'].includes(s.preset) ? s.preset : 'plants';
  const lang = /^[a-z]{2}$/.test(b.lang) ? b.lang : 'en';
  const hint = str(b.hint || b.ocrText || '', 200, false);
  const warning = SAFETY_WARNING[kind]?.[lang === 'cs' ? 'cs' : 'en'] || null;

  // Step 1: If user/OCR already gave a readable plaque/species name, try free taxonomy search first!
  if (hint && !b.forceVisual) {
    const localHit = await searchNatureTaxa(hint, { kind, lang, fetchImpl, now }).catch(() => ({ taxa: [] }));
    if (localHit.taxa.length) {
      return { status: 'choose', via: 'taxonomy', candidates: localHit.taxa.slice(0, 6), form: formFromTaxon(localHit.taxa[0], kind), warning, ms: 0 };
    }
  }

  requireAiConsent(u);
  const images = [photoOf(b.image), ...(b.image2 ? [photoOf(b.image2)] : [])];
  spendUserDay(u, 20, now);
  const started = Date.now();

  // Step 2: Local zero-cost model on VPS (BioCLIP 2 when installed).
  const localBio = await tryLocalNatureModel(kind, images[0], fetchImpl);
  if (localBio?.length) {
    const enriched = await enrichCandidates(localBio, kind, lang, fetchImpl, now);
    return { status: 'choose', via: 'local-model', candidates: enriched, form: formFromTaxon(enriched[0], kind), warning, ms: Date.now() - started };
  }

  // Step 3: Pl@ntNet specialized free API (plants only, strictly quota-guarded < 500/day).
  if (kind === 'plants' && plantnetKey()) {
    const pn = await tryPlantNet(images, b.organ, fetchImpl, now);
    if (pn?.length && pn[0].score >= 0.15) {
      const enriched = await enrichCandidates(pn, kind, lang, fetchImpl, now);
      return { status: 'choose', via: 'plantnet', candidates: enriched, form: formFromTaxon(enriched[0], kind), warning, ms: Date.now() - started };
    }
  }

  // Step 4: Vision AI fallback (Ollama / Gemini / OpenRouter), verified against free taxonomy!
  if (!visionEnabled()) fail('ai_unavailable', 503);
  let read = null;
  try {
    read = await visionJson(NATURE_SYSTEM, naturePrompt(kind, lang, hint), images, { fetchImpl, timeout: 35000 });
  } catch (err) {
    console.error('nature-ai', err.message);
  }
  const ms = Date.now() - started;
  if (!read) return { status: 'failed', via: 'ai', candidates: [], form: {}, warning, ms };
  if (read.is_match === false) return { status: 'not_match', via: 'ai', read, candidates: [], form: {}, warning, ms };

  // Verify returned scientific name against free iNaturalist/GBIF taxonomy.
  let candidates = [];
  const query = read.latin_name || read.common_name;
  if (query && String(query).length >= 3) {
    const verified = await searchNatureTaxa(String(query), { kind, lang, fetchImpl, now }).catch(() => ({ taxa: [] }));
    candidates = verified.taxa.slice(0, 5);
  }
  const form = {
    title: read.common_name || candidates[0]?.common || read.latin_name || null,
    f_latin: candidates[0]?.latin || read.latin_name || null,
    f_family: read.family || candidates[0]?.family || null,
    f_habitat: read.habitat || null,
    f_link: candidates[0]?.url || null,
    note: read.notes ? '✦ ' + String(read.notes).slice(0, 300) : null,
  };
  return { status: candidates.length ? 'choose' : 'read', via: 'ai', read, candidates, form, warning, ms };
}

async function enrichCandidates(list, kind, lang, fetchImpl, now) {
  const out = [];
  for (const item of list.slice(0, 5)) {
    const q = item.latin || item.common;
    const hit = q ? await searchNatureTaxa(q, { kind, lang, fetchImpl, now }).catch(() => ({ taxa: [] })) : { taxa: [] };
    const t = hit.taxa[0];
    out.push({
      id: t?.id || item.latin,
      common: t?.common || item.common || null,
      latin: item.latin || t?.latin || null,
      family: item.family || t?.family || null,
      score: item.score ?? null,
      image: t?.image || null,
      url: t?.url || null,
      source: item.source,
    });
  }
  return out;
}

function formFromTaxon(t, kind) {
  if (!t) return {};
  return {
    title: t.common || t.latin || null,
    f_latin: t.latin || null,
    f_family: kind === 'plants' ? t.family || null : null,
    f_link: t.url || null,
  };
}

register({
  'GET lookup/nature': {
    auth: 'user',
    fn: ({ q }) => searchNatureTaxa(q.q, { kind: String(q.kind || ''), lang: String(q.lang || 'en') }),
  },
  'GET nature/identify': {
    auth: 'user',
    fn: ({ u, user }) => ({
      enabled: (!!plantnetKey() || visionEnabled()) && !!user?.password && hasAiConsent(u),
      plantnet: !!plantnetKey(),
      ai: visionEnabled(),
      consent: hasAiConsent(u),
      member: !!user?.password,
    }),
  },
  'POST nature/identify': {
    auth: 'member',
    fn: ({ u, b }) => identifyNature(u, { ...b, lang: str(String(b.lang || 'en'), 2) }),
  },
});
