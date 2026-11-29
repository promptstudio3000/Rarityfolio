// Import from screenshots of other apps (Pokellector, Pokécardex, Collectr without Pro…): a vision
// model lists the cards it can read, the importer matches them like CSV rows, and every row waits
// for the collector's confirmation in the preview. Screenshots are not stored.
import { env } from '../env.mjs';
import { fail, str } from '../db.mjs';
import { ollamaChat, extractJson } from '../ollama.mjs';
import { requireAiConsent, hasAiConsent } from '../account.mjs';
import { register } from './routes.mjs';
import { aiEnabled, photoOf } from '../scan-ai.mjs';
import { addImportRows } from './imports.mjs';

const model = () => env('IMPORT_VISION_MODEL') || process.env.OLLAMA_VISION_MODEL || 'kimi-k3';

export const SCREENSHOT_PROMPT = `You read a screenshot of a Pokémon TCG collection app (for example Collectr, Pokellector, Pokécardex, Dex, TCGplayer), a set checklist or a binder page.
List every Pokémon card that the screenshot shows as part of the user's collection.
Rules:
- Copy text exactly as shown: the card name, the collector number (e.g. "4/102", "SWSH050", "TG05/TG30") and the set name or set code.
- A set checklist marks owned cards (in colour, ticked, with a count) and missing ones (grey, faded, empty). List only owned cards.
- "set": the set shown next to the card; on a page about one set, its name from the header.
- "variant": only when the screen states it ("Reverse Holo", "Holo", "1st Edition", "Poké Ball", "Master Ball"…), otherwise "".
- "qty": only when a quantity is shown ("x3", "Qty 2"), otherwise null.
- "language": "ja" for Japanese cards, "en" for English, "" if not shown.
- Skip cards that are cut off or unreadable. Never guess a number you cannot read.
Return only JSON: {"set_title": "", "cards": [{"name": "", "number": "", "set": "", "variant": "", "qty": null, "language": "", "owned": true, "confidence": 0.0}]}`;

/** The cards of a model reply as import rows (owned ones only, at most 200). */
export function rowsFromReply(reply) {
  const json = typeof reply === 'string' ? extractJson(reply) : reply;
  const cards = Array.isArray(json?.cards) ? json.cards : [];
  const title = typeof json?.set_title === 'string' ? json.set_title.trim() : '';
  const text = (v, n) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '');
  return cards
    .filter((c) => c && typeof c === 'object' && c.owned !== false && text(c.name, 100))
    .slice(0, 200)
    .map((c) => {
      const qty = Number(c.qty);
      return {
        name: text(c.name, 100),
        number: text(c.number, 30),
        set: text(c.set, 100) || title.slice(0, 100),
        variant: text(c.variant, 60),
        qty: Number.isInteger(qty) && qty > 0 && qty < 1000 ? qty : null,
        lang: /^(ja|jp|japanese)$/i.test(text(c.language, 20)) ? 'ja' : '',
        confidence: Number.isFinite(Number(c.confidence)) ? Number(c.confidence) : null,
        source: 'screenshot',
      };
    });
}

// At most 60 screenshots per member in 10 minutes.
const recent = new Map();
function limit(user) {
  const now = Date.now(),
    list = (recent.get(user) || []).filter((t) => t > now - 600000);
  if (list.length >= 60) fail('try_later', 429);
  list.push(now);
  recent.set(user, list);
}

export async function importScreenshot(u, b, { fetchImpl = fetch } = {}) {
  requireAiConsent(u);
  if (!aiEnabled()) fail('ai_unavailable', 503);
  const image = photoOf(b.image);
  limit(u);
  const started = Date.now();
  let content = '';
  try {
    content = await ollamaChat(model(), [{ role: 'user', content: SCREENSHOT_PROMPT, images: [image] }], { fetchImpl, timeout: 120000 });
  } catch (err) {
    if (err?.status === 429) fail('try_later', 429);
    fail('ai_unavailable', 503);
  }
  const rows = rowsFromReply(content);
  // One line per screenshot for diagnosing misses: counts only, never card data or the image.
  console.log('import-screenshot ' + JSON.stringify({ model: model(), cards: rows.length, ms: Date.now() - started }));
  if (!rows.length) {
    if (!b.id) fail('nothing_read', 422);
    return { id: Number(b.id), added: 0 };
  }
  const view = addImportRows(u, { id: b.id ? Number(b.id) : null, format: 'screenshot', filename: str(b.filename || 'Snímky obrazovky', 200, false), rows });
  return { id: view.id, added: view.added, counts: view.counts };
}

register({
  'GET import-ai': { auth: 'user', fn: ({ user }) => ({ enabled: aiEnabled() && !!user?.password && hasAiConsent(user.id), consent: hasAiConsent(user?.id) }) },
  'POST import-screenshot': { auth: 'member', fn: ({ u, b }) => importScreenshot(u, b) },
});
