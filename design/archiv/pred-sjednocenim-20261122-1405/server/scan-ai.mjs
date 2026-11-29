// Ollama Cloud fallback for the scanner, used only when the on-device reading is not certain.
// 1) "read": a vision model transcribes the printed fields of the photo as JSON;
// 2) the catalogue matcher (scan.mjs) decides with those fields;
// 3) "choose": if several cards still fit, the model compares the photo with the official
//    images of the candidates. Its answer counts only when it is one of the candidates, agrees
//    with what was read and is confident; otherwise the user picks from the candidates.
// Card data, printings and prices always come from the catalogue, never from the model.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fail, str, root } from './db.mjs';
import { identify, norm, numberKey } from './scan.mjs';

const base = () => (process.env.OLLAMA_BASE_URL || 'https://ollama.com').replace(/\/+$/, '');
const readModel = () => process.env.OLLAMA_VISION_MODEL || 'gemma4:31b';
const chooseModel = () => process.env.OLLAMA_CHOOSE_MODEL || readModel();
export const aiEnabled = () => !!process.env.OLLAMA_API_KEY && process.env.POKELANDIA_SCAN_AI !== 'off';

export const READ_SYSTEM =
  'You are a meticulous Pokémon TCG card transcriber. You report only what is printed or visibly present ' +
  'on the physical card in the photo. Never complete a field from memory of what the card "should" say. ' +
  'If something is not clearly legible, use null. Reply with exactly one JSON object and nothing else.';

export const READ_PROMPT = `Transcribe the Pokémon TCG card in this photo. Return this JSON object:
{
  "is_pokemon_card": true | false,
  "card_side": "front" | "back",
  "language": "en" | "ja" | "de" | "fr" | "it" | "es" | "pt" | "ko" | "zh" | "other" | null,
  "name": string | null,
  "hp": number | null,
  "supertype": "Pokémon" | "Trainer" | "Energy" | null,
  "collector_number": string | null,
  "printed_total": string | null,
  "set_code": string | null,
  "regulation_mark": string | null,
  "rarity_symbol": "circle" | "diamond" | "star" | "double_star" | "triple_star" | "gold_star" | "promo_star" | "none" | null,
  "set_symbol": string | null,
  "illustrator": string | null,
  "copyright_year": string | null,
  "attacks": [string],
  "finish": "non_holo" | "holo" | "reverse_holo" | "full_art" | "textured" | "unknown",
  "reverse_pattern": "standard" | "poke_ball" | "master_ball" | "energy_ball" | "cosmos" | null,
  "edition_mark": "1st_edition" | "shadowless" | "none" | null,
  "stamps": [string],
  "border": "yellow" | "silver" | "gold" | "black" | "white" | "none" | null,
  "signature": string | null,
  "confidence": { "name": 0..1, "collector_number": 0..1, "printed_total": 0..1, "set_code": 0..1, "finish": 0..1 },
  "issues": [string]
}
Field notes:
- name: the title exactly as printed, including "ex", "EX", "GX", "V", "VMAX", "VSTAR", "δ", "☆", "LV.X" and owner prefixes such as "Team Rocket's". For a basic Energy card write the type in words, e.g. "Lightning Energy", never a symbol.
- collector_number: the part before the slash, copied exactly with leading zeros and letter prefixes ("148", "025", "TG05", "GG12", "SV045", "RC5", "H12", "SWSH123"). printed_total: the part after the slash ("193", "TG30"); null when there is no slash.
- set_code: the set abbreviation printed beside the number on 2023+ cards (e.g. "PAL" in "PAL EN 148/193"); null when none is printed.
- regulation_mark: the single letter in a small box at the bottom left (D–J).
- finish: "holo" = foil only inside the artwork window; "reverse_holo" = foil on the card body outside the artwork (say which pattern in reverse_pattern); "full_art" = artwork covers the whole card.
- stamps: visible stamps or overprints, e.g. "Prerelease", "Staff", "Pokémon League", "Battle Academy", "Play! Pokémon", "World Championships", "Pokémon Day", "Professor Program", "Trick or Trade", "Holiday Calendar", "GameStop", "EB Games".
- signature: a player's handwritten signature printed across the artwork (World Championships deck cards; the older ones also have a gold border). Give the name if legible, "present" if a signature is visible but illegible, null if there is none. Look closely: it is often thin and partly over the artwork.
Rules:
- The number is on the bottom strip: bottom left on 2011+ cards, bottom right on older ones. Copy characters exactly. If one digit is hidden by glare or a sleeve, return null instead of guessing.
- If several cards are visible, describe only the one closest to the centre.
- If only the card back is visible, set card_side to "back" and leave the rest null.`;

export function choosePrompt(candidates, read) {
  const lines = candidates.map(
    (c, i) =>
      `[${i + 1}] id=${c.id} · ${c.name} · ${c.set_name} (${c.code}, ${String(c.released || '').slice(0, 4)}) · ${c.number}${c.total ? '/' + c.total : ''} · printings: ` +
      c.printings.map((p) => `${p.id} = ${[p.variant, p.edition].filter(Boolean).join(' / ')}`).join('; '),
  );
  return `Image 1 is a photo of one physical Pokémon card. Images 2–${candidates.length + 1} are official scans of the candidate catalogue cards listed below, in the same order.

Candidates:
${lines.join('\n')}

What the photo reads (may contain errors): ${JSON.stringify(read || {})}

Decide which candidate is exactly the same card: same artwork, same name, same collector number and printed total, and the same set symbol. Reprints often share artwork and name but differ in set symbol, number, copyright year, border, stamps or a player signature, so check those. Then decide the printing only from visible evidence (foil pattern, stamps, 1st Edition mark).

Reply with exactly one JSON object:
{
  "match": "<candidate id>" | null,
  "printing": "<printing id>" | null,
  "confidence": 0..1,
  "evidence": [string],
  "rejected": { "<candidate id>": "reason" }
}
Use null for match when none is clearly identical or when you are not certain. Use null for printing when the finish or stamp cannot be seen.`;
}

/** The first JSON object in a model reply (plain, fenced or surrounded by prose). */
export function extractJson(text) {
  const s = String(text ?? '');
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0,
    quoted = false,
    escaped = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        return JSON.parse(body.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function chat(model, messages, fetchImpl, timeout = 30000) {
  const res = await fetchImpl(base() + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OLLAMA_API_KEY },
    body: JSON.stringify({ model, stream: false, think: false, options: { temperature: 0 }, messages }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw Object.assign(new Error('ollama_http_' + res.status), { status: res.status });
  const data = await res.json();
  return data.message?.content || '';
}
/** One retry when the reply is not JSON. */
async function ask(model, messages, fetchImpl) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const json = extractJson(await chat(model, messages, fetchImpl));
    if (json && typeof json === 'object') return json;
  }
  return null;
}

// At most 30 AI scans per member in 10 minutes.
const recent = new Map();
function limit(user) {
  const now = Date.now(),
    list = (recent.get(user) || []).filter((t) => t > now - 600000);
  if (list.length >= 30) fail('try_later', 429);
  list.push(now);
  recent.set(user, list);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => t > now - 600000)) recent.delete(k);
}

function photoOf(value) {
  const b64 = str(value, 2200000).replace(/^data:image\/[a-z]+;base64,/, '');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 1000 || buf.length > 1600000) fail('invalid_image');
  const jpg = buf[0] === 255 && buf[1] === 216,
    png = buf.subarray(0, 4).toString('hex') === '89504e47',
    webp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  if (!jpg && !png && !webp) fail('invalid_image');
  return buf.toString('base64');
}
const publicDir = () => join(root, 'public');
function officialImage(card) {
  if (!card.image?.startsWith('/assets/card-fronts/') || card.image.includes('..')) return null;
  const file = join(publicDir(), card.image);
  return existsSync(file) ? readFileSync(file).toString('base64') : null;
}

const conf = (read, field) => Number(read?.confidence?.[field] ?? 0);
const STAMP_WORDS = [
  [/prerelease/, /prerelease/],
  [/staff/, /staff/],
  [/battle academy/, /battle academy/],
  [/play pokemon|prize pack/, /prize pack/],
  [/trick or trade/, /trick or trade/],
  [/holiday/, /holiday calendar/],
  [/gamestop/, /gamestop/],
  [/eb games/, /eb games/],
  [/7 eleven|seven eleven/, /7 eleven/],
  [/league/, /league|stamped/],
  [/pokemon day|professor|pokemon center|world championships/, /stamped/],
  [/jumbo/, /jumbo/],
];
// Printings that need visible evidence (a stamp, an oversized card) before they are suggested.
const STAMPED = /prerelease|staff|battle academy|prize pack|trick or trade|holiday calendar|gamestop|eb games|7 eleven|stamped|jumbo/;

/** The printing the visible finish, stamps and edition mark point to; null when not unique. */
export function printingFromRead(card, read) {
  const list = card.printings || [];
  if (list.length === 1) return list[0].id;
  if (!read || conf(read, 'finish') < 0.7) return null;
  const label = (p) => norm(p.variant + ' ' + p.edition);
  let pool = list;
  // World Championships 2004–2012 printings carry the player's name.
  const surname = read.signature ? norm(read.signature).split(' ').filter((w) => w.length > 2).at(-1) : '';
  if (surname) {
    const signed = pool.filter((p) => label(p).includes(surname));
    if (signed.length === 1) return signed[0].id;
  }
  // Only stamps the catalogue knows count; a misread label ("Single Strike") is ignored.
  const stamps = (read.stamps || []).map(norm).filter((s) => s && STAMP_WORDS.some(([seen]) => seen.test(s)));
  if (stamps.length) {
    pool = pool.filter((p) => stamps.some((s) => STAMP_WORDS.some(([seen, want]) => seen.test(s) && want.test(label(p)))));
  } else pool = pool.filter((p) => !STAMPED.test(label(p)));
  if (read.edition_mark === '1st_edition') pool = pool.filter((p) => /1st edition/.test(label(p)));
  else if (read.edition_mark === 'shadowless') pool = pool.filter((p) => /shadowless/.test(label(p)));
  else pool = pool.filter((p) => !/1st edition/.test(label(p)));
  const pattern = read.reverse_pattern;
  const finish = read.finish;
  const wanted =
    finish === 'reverse_holo'
      ? pattern === 'poke_ball'
        ? /poke ball/
        : pattern === 'master_ball'
          ? /master ball/
          : pattern === 'energy_ball'
            ? /energy ball/
            : pattern === 'cosmos'
              ? /cosmos reverse/
              : /reverse/
      : finish === 'holo' || finish === 'full_art' || finish === 'textured'
        ? pattern === 'cosmos'
          ? /cosmos/
          : /holo|cosmos/
        : finish === 'non_holo'
          ? /normal/
          : null;
  if (wanted) {
    const narrowed = pool.filter((p) => wanted.test(label(p)) && !(finish !== 'reverse_holo' && /reverse/.test(label(p))));
    if (narrowed.length) pool = narrowed;
    else if (pool.length > 1) return null;
  }
  return pool.length === 1 ? pool[0].id : null;
}

/** The model's pick must agree with what was read confidently. */
function agrees(card, read) {
  if (!read) return true;
  if (read.collector_number && conf(read, 'collector_number') >= 0.8 && numberKey(read.collector_number) !== numberKey(card.number)) return false;
  if (read.printed_total && conf(read, 'printed_total') >= 0.8 && card.total && /^\d+$/.test(read.printed_total) && +read.printed_total !== card.total) return false;
  if (read.set_code && conf(read, 'set_code') >= 0.8 && card.released >= '2023-01-01' && String(read.set_code).toUpperCase() !== String(card.code).toUpperCase()) return false;
  return true;
}

export async function aiScan(user, b, opts = {}) {
  const r = await scanWithAi(user, b, opts);
  // One line per AI scan for diagnosing misses: no photo and no user.
  const read = r.read && {
    card: r.read.is_pokemon_card,
    side: r.read.card_side,
    name: r.read.name,
    number: r.read.collector_number,
    total: r.read.printed_total,
    code: r.read.set_code,
    conf: r.read.confidence,
    issues: r.read.issues,
  };
  console.log('scan-ai ' + JSON.stringify({ status: r.status, reason: r.reason || null, via: r.via || null, card: r.card || r.hint || null, ms: r.ms, candidates: r.candidates?.length || 0, read }));
  return r;
}

async function scanWithAi(user, b, { fetchImpl = fetch } = {}) {
  if (!aiEnabled()) fail('ai_unavailable', 503);
  const photo = photoOf(b.image);
  limit(user);
  const started = Date.now();
  const ocr = str(b.text || '', 16000, false);
  const models = { read: readModel(), choose: null };
  let read = null;
  try {
    read = await ask(models.read, [
      { role: 'system', content: READ_SYSTEM },
      { role: 'user', content: READ_PROMPT, images: [photo] },
    ], fetchImpl);
  } catch (err) {
    console.error('scan-ai read', err.message);
  }
  const local = identify(ocr);
  if (!read) return { status: local.candidates.length ? 'choose' : 'none', reason: 'ai_failed', candidates: local.candidates.slice(0, 6), read: null, models, ms: Date.now() - started };
  if (read.card_side === 'back') return { status: 'none', reason: 'card_back', candidates: [], read, models, ms: Date.now() - started };
  // "Not a Pokémon card" is often a small, tilted or glared card: never a dead end, offer what the device read.
  if (read.is_pokemon_card === false)
    return { status: local.candidates.length ? 'choose' : 'none', reason: 'not_recognised', candidates: local.candidates.slice(0, 6), read, models, ms: Date.now() - started };
  const pair = read.collector_number ? read.collector_number + (read.printed_total ? '/' + read.printed_total : '') : '';
  const match = identify([ocr, read.name, pair, read.set_code ? read.set_code + ' EN' : ''].filter(Boolean).join(' '), {
    name: read.name,
    number: read.collector_number,
    total: read.printed_total,
    code: read.set_code,
    wcd: read.border === 'gold' || !!read.signature,
    signature: read.signature && read.signature !== 'present' ? read.signature : null,
    year: String(read.copyright_year || '').match(/\d{4}/g)?.at(-1),
  });
  const result = (status, card, printing, extra = {}) => ({
    status,
    card: card?.id || null,
    printing,
    candidates: (card ? [card, ...match.candidates.filter((c) => c.id !== card.id)] : match.candidates).slice(0, 6),
    read,
    models,
    ms: Date.now() - started,
    ...extra,
  });
  if (match.certain && agrees(match.certain, read)) return result('certain', match.certain, printingFromRead(match.certain, read), { via: 'read' });
  // Several cards still fit: let the model compare the photo with the official images.
  const pool = match.candidates.filter((c) => c.evidence.number || c.evidence.name >= 0.6).slice(0, 6);
  // World Championships reprints differ from the original only by a thin player signature,
  // which no tested model saw reliably: such pairs are always confirmed by the user.
  if (match.twins && pool.some((c) => /world championships/i.test(c.set_name)))
    return result('choose', null, null, { hint: pool[0].id, reason: 'worlds_twin' });
  const images = pool.map(officialImage);
  if (pool.length && images.every(Boolean)) {
    models.choose = chooseModel();
    let answer = null;
    try {
      answer = await ask(models.choose, [{ role: 'user', content: choosePrompt(pool, read), images: [photo, ...images] }], fetchImpl);
    } catch (err) {
      console.error('scan-ai choose', err.message);
    }
    const picked = answer && pool.find((c) => c.id === answer.match);
    // An image comparison alone is not proof: the number on the photo must confirm the pick
    // (basic energies and other unnumbered look-alikes always go to the user).
    const numbered = read.collector_number && conf(read, 'collector_number') >= 0.8 && numberKey(read.collector_number) === numberKey(picked?.number);
    if (picked && numbered && Number(answer.confidence) >= 0.9 && agrees(picked, read)) {
      const printing = picked.printings.some((p) => p.id === answer.printing) ? answer.printing : printingFromRead(picked, read);
      return result('certain', picked, printing, { via: 'choose', evidence: (answer.evidence || []).slice(0, 6).map(String) });
    }
    // A pick the number does not confirm is not offered as the likely card.
    return result('choose', null, null, { hint: numbered ? picked.id : null });
  }
  return result(match.candidates.length ? 'choose' : 'none', null, null);
}

/** Printing suggestion for a card the device already identified (finish and stamps are visual). */
export async function aiPrinting(user, b, card, { fetchImpl = fetch } = {}) {
  if (!aiEnabled()) fail('ai_unavailable', 503);
  const photo = photoOf(b.image);
  limit(user);
  const read = await ask(readModel(), [
    { role: 'system', content: READ_SYSTEM },
    { role: 'user', content: READ_PROMPT, images: [photo] },
  ], fetchImpl).catch(() => null);
  if (!read) return { printing: null, read: null };
  if (!agrees({ ...card, total: card.total ?? null }, read)) return { printing: null, read, mismatch: true };
  return { printing: printingFromRead(card, read), read };
}
