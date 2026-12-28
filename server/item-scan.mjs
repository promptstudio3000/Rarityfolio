// Universal preset-aware item scanner for own collections (OCR + free catalog cascade + Vision AI).
// Cascading order (frugal by design):
//   1. On-device OCR / barcode text passed by client → free catalog lookup first (ISBN, MusicBrainz/
//      Discogs, Rebrickable LEGO set, Open Food/Products Facts, iNaturalist/GBIF) — 0 AI cost!
//   2. Only when free/local lookup did not resolve (or user explicitly asks for AI): Vision AI
//      (Ollama Cloud / Gemini Flash / OpenRouter via server/vision-ai.mjs) reads the photo together
//      with any on-device OCR text and maps visible details onto the collection's actual fields.
// Guarded by member auth + requireAiConsent(u) + per-member rate limits. Nothing is saved here.
// Books: the model only reads what the cover prints (title, author, ISBN); the facts then come from
// the catalogues the app already has: the edition by that ISBN, or the work by title and author.
// Only for the member's own custom collections: coins have their own scanner (coins-scan.mjs) and
// nature collections theirs (nature.mjs), so a request for one of those is refused.
import { all, fail, str } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace } from './collections.mjs';
import { requireAiConsent, hasAiConsent } from './account.mjs';
import { photoOf } from './scan-ai.mjs';
import { visionEnabled, activeVisionProvider, visionJson } from './vision-ai.mjs';
import { lookupIsbn, searchBooks } from './isbn.mjs';
import { foundBook, foundEdition } from './find.mjs';
import { lookupRecord } from './music.mjs';
import { lookupBarcode } from './products-lookup.mjs';
import { lookupLegoSet } from './lego.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { legoSetNumber, barcodesIn } from '../public/label-parse.js';
import { lookupLimit } from './lookup-quota.mjs';
import { LANG_NAMES, NATURE_KINDS } from './nature.mjs';

const recent = new Map();
function limit(u) {
  const now = Date.now();
  const list = (recent.get(u) || []).filter((t) => t > now - 864e5);
  if (list.filter((t) => t > now - 36e5).length >= 20 || list.length >= 60) fail('try_later', 429);
  list.push(now);
  recent.set(u, list);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => t > now - 864e5)) recent.delete(k);
}

const ITEM_SYSTEM =
  'You are a meticulous collectibles cataloguer. Report only what is clearly visible on the physical item, box, or label in the photo(s), assisted by any OCR text provided. Never invent details that cannot be seen. Reply with one JSON object and nothing else.';

function buildPrompt(space, fields, lang, ocrText, barcode) {
  const spec = fields
    .filter((f) => !f.retired && !f.private)
    .slice(0, 14)
    .map((f) => {
      let opts = null;
      try {
        opts = f.options ? JSON.parse(f.options) : null;
      } catch {}
      return {
        key: f.key,
        label: f.label,
        type: f.type,
        ...(f.unit ? { unit: f.unit } : {}),
        ...(Array.isArray(opts) && opts.length ? { options: opts } : {}),
      };
    });
  const langName = (LANG_NAMES[lang] || 'English') + ' (keep brand, model and title names as printed)';
  return `Collection: ${space.name} (preset: ${space.preset || 'custom'}).
Language for descriptions/country: ${langName}.
${barcode ? `Barcode read on device: ${barcode}\n` : ''}${ocrText ? `Text read on device (OCR, may contain typos): ${JSON.stringify(ocrText.slice(0, 800))}\n` : ''}
Collection fields to fill when visible:
${JSON.stringify(spec)}

Return this JSON object:
{
  "title": string | null,        // concise item name / brand + model / title
  "year": number | null,         // 4-digit year if visible or clearly identifiable
  "country": string | null,      // country of origin if visible
  "condition": string | null,    // brief visible condition only if obvious
  "fields": { "<key>": string | number | boolean | null }, // ONLY keys from the list above; for type "select" pick ONLY from its "options"
  "confidence": 0..1,
  "notes": string | null         // short visible details or uncertainties
}
Rules: never guess; use null for unreadable fields.`;
}

function mapForm(read, fields) {
  if (!read || typeof read !== 'object') return {};
  const form = {};
  if (typeof read.title === 'string' && read.title.trim()) form.title = read.title.trim().slice(0, 200);
  const year = Number(read.year);
  if (Number.isInteger(year) && year >= 1400 && year <= new Date().getFullYear() + 1) form.year_from = year;
  if (typeof read.country === 'string' && read.country.trim()) form.country = read.country.trim().slice(0, 60);
  if (typeof read.condition === 'string' && read.condition.trim()) form.condition = read.condition.trim().slice(0, 40);
  if (typeof read.notes === 'string' && read.notes.trim()) form.note = '✦ ' + read.notes.trim().slice(0, 300);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const rawFields = read.fields && typeof read.fields === 'object' ? read.fields : {};
  for (const [k, v] of Object.entries(rawFields)) {
    const def = byKey.get(k);
    if (!def || v == null || v === '') continue;
    if (def.type === 'bool') form['f_' + k] = v ? '1' : '';
    else if (def.type === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) form['f_' + k] = String(n);
    } else if (def.type === 'select') {
      let opts = [];
      try {
        opts = def.options ? JSON.parse(def.options) : [];
      } catch {}
      const match = opts.find((o) => String(o).toLowerCase() === String(v).trim().toLowerCase());
      if (match) form['f_' + k] = match;
    } else if (def.type === 'barcode') {
      const n = normalizeBarcode(String(v));
      if (n) form['f_' + k] = n.code;
    } else if (def.type === 'text' || def.type === 'longtext' || def.type === 'url') {
      form['f_' + k] = String(v).trim().slice(0, def.type === 'longtext' ? 1000 : 200);
    }
  }
  return form;
}

/** Tries zero-AI free catalog APIs from barcode / OCR before calling Vision AI. */
async function tryFreeCascade(space, barcode, ocrText, fetchImpl) {
  // A book's ISBN printed as digits (the back cover, the copyright page) is as good as its barcode.
  const code = (barcode ? normalizeBarcode(barcode) : null) || (space.preset === 'books' && ocrText ? barcodesIn(ocrText).find((c) => c.kind === 'isbn') : null) || null;
  if (code) {
    if (code.kind === 'isbn') {
      const r = await lookupIsbn(code.code, { fetchImpl }).catch(() => null);
      if (r?.book) {
        return {
          via: r.book.source || 'openlibrary',
          form: {
            title: r.book.title,
            year_from: r.book.year,
            f_isbn: code.code,
            f_author: r.book.authors?.join(', ') || null,
            f_publisher: r.book.publisher,
            f_edition: r.book.edition,
            f_series: r.book.series,
          },
          summary: [r.book.title, r.book.authors?.join(', '), r.book.year].filter(Boolean).join(' · '),
          // The same book as the search by code gives it, so its cover and source come along.
          item: foundEdition(r.book, code.code),
        };
      }
    } else if (space.preset === 'music') {
      const r = await lookupRecord(code.code, { fetchImpl }).catch(() => null);
      if (r?.record) {
        return {
          via: r.record.source || 'musicbrainz',
          form: {
            title: [r.record.artist, r.record.title].filter(Boolean).join(' – '),
            year_from: r.record.year,
            f_code: code.code,
            f_artist: r.record.artist,
            f_album: r.record.title,
            f_label: r.record.label,
            f_catno: r.record.catno,
            f_pressing: r.record.pressing,
          },
          summary: [r.record.artist, r.record.title, r.record.year].filter(Boolean).join(' · '),
        };
      }
    } else {
      const r = await lookupBarcode(code.code, { preset: space.preset || '', fetchImpl }).catch(() => null);
      if (r?.product) {
        return {
          via: r.product.source || 'openproductsfacts',
          form: {
            title: r.product.title,
            country: r.product.country,
            f_code: code.code,
            f_brand: r.product.brand,
            f_producer: r.product.brand,
            f_maker: r.product.brand,
            f_volume: r.product.volume,
            f_abv: r.product.abv,
          },
          summary: [r.product.brand, r.product.title].filter(Boolean).join(' · '),
        };
      }
    }
  }
  if (space.preset === 'lego' && ocrText) {
    // The number printed most often on the box, never a year or a barcode (public/label-parse.js).
    const setNumber = legoSetNumber(ocrText);
    if (setNumber) {
      const r = await lookupLegoSet(setNumber, { fetchImpl }).catch(() => null);
      if (r?.set) {
        return {
          via: 'rebrickable',
          form: {
            title: r.set.title,
            year_from: r.set.year,
            f_set_number: r.set.set_number,
            f_pieces: r.set.pieces,
            f_theme: r.set.theme,
            f_link: r.set.url,
          },
          summary: [r.set.set_number, r.set.title, r.set.year].filter(Boolean).join(' · '),
        };
      }
    }
  }
  return null;
}

const BOOK_SYSTEM =
  'You read book covers for a library catalogue. Report only what is printed on the book in the photo(s): its cover, spine, back or title page. Never complete anything from memory of the book. Reply with one JSON object and nothing else.';

// Short on purpose: a short question and a short answer are a cheap call.
function bookPrompt(ocrText) {
  return `${ocrText ? `Text read on device (OCR, may contain typos): ${JSON.stringify(ocrText.slice(0, 600))}\n` : ''}Return this JSON object:
{
  "is_book": boolean,       // false when the photo shows no book, comic or magazine
  "title": string | null,   // the main title as printed, in its own language
  "subtitle": string | null,
  "authors": [string],      // as printed, "First Last"; [] when none is visible
  "isbn": string | null,    // only digits clearly printed on the book (often above the barcode)
  "publisher": string | null,
  "year": number | null,    // only when printed
  "series": string | null,  // the story series this volume belongs to and its number ("Dune 2"), not the publisher's imprint or collection
  "edition": string | null  // e.g. "2nd edition" when printed
}
Rules: never guess; use null for anything unreadable or partly hidden. Write titles and names in ordinary capitalisation even when the cover prints them in capitals ("THE HOBBIT" is "The Hobbit", "ANDRÉ BRETON" is "André Breton").`;
}

const said = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
// A cover shouts. The model is asked to write its capitals as ordinary words; where it still
// hands them over, they are calmed here. Only a text wholly in capitals is touched ("McCaffrey"
// stays), and nothing as short as an acronym ("DAW").
const shouts = (s) => s.length > 3 && s === s.toUpperCase() && /\p{Lu}{2}/u.test(s);
/** A name: every word with a capital ("ANDRÉ BRETON", "JEAN-PAUL SARTRE", "O'BRIEN"). */
const calmName = (s) => (shouts(s) ? s.toLowerCase().replace(/(^|[\s\-.'’(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s);
/** A title as a catalogue writes it: a capital at its start and after a full stop or a colon. */
const calmTitle = (s) => (shouts(s) ? s.toLowerCase().replace(/(^|[.:!?]\s+)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s);
// Titles and names compared without case, accents and punctuation.
const plain = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The same title, or one of them with a subtitle the other leaves out. */
function sameTitle(a, b) {
  const x = plain(a);
  const y = plain(b);
  if (x.length < 2 || y.length < 2) return false;
  return x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ');
}
/** One surname in common ("J. R. R. Tolkien" and "John Ronald Reuel Tolkien"). */
function sharesAuthor(a, b) {
  const last = (list) => new Set(list.map((n) => plain(n).split(' ').filter((w) => w.length > 1).pop()).filter(Boolean));
  const mine = last(a);
  return [...last(b)].some((n) => mine.has(n));
}

/**
 * What the model read on a book, and what the catalogues know of it. `items` are found items as
 * the search by name gives them (server/find.mjs): the edition when the ISBN was on the photo and
 * a catalogue has it (`sure`), otherwise the works whose title and author fit what was read. A
 * translated edition whose work is listed under the original title is not offered: its title
 * would replace the one on the cover.
 */
async function bookRead(read, fields, fetchImpl) {
  const title = calmTitle(said(read.title, 160));
  const authors = (Array.isArray(read.authors) ? read.authors : []).map((a) => calmName(said(a, 80))).filter(Boolean).slice(0, 4);
  const code = normalizeBarcode(said(read.isbn, 32));
  const isbn = code?.kind === 'isbn' ? code.code : null;
  const year = Number(read.year);
  const codeField = fields.find((f) => f.type === 'barcode' && !f.retired);
  const own = new Set(fields.filter((f) => !f.retired).map((f) => 'f_' + f.key));
  const seen = {
    title: [title, calmTitle(said(read.subtitle, 160))].filter(Boolean).join(': ').slice(0, 200),
    year_from: Number.isInteger(year) && year >= 1400 && year <= new Date().getFullYear() + 1 ? year : null,
    f_author: authors.join(', '),
    f_publisher: calmName(said(read.publisher, 120)),
    f_series: calmName(said(read.series, 120)),
    f_edition: said(read.edition, 80),
    ...(codeField && isbn ? { ['f_' + codeField.key]: isbn } : {}),
  };
  const form = Object.fromEntries(Object.entries(seen).filter(([k, v]) => v != null && v !== '' && (!k.startsWith('f_') || own.has(k))));
  let items = [];
  if (isbn) {
    const book = (await lookupIsbn(isbn, { fetchImpl }).catch(() => null))?.book;
    if (book) {
      const it = foundEdition(book, isbn);
      items = [{ ...it, fill: { ...it.fill, ...(codeField ? { ['f_' + codeField.key]: isbn } : {}) }, sure: true }];
    }
  }
  if (!items.length && title) {
    let works = (await searchBooks([title, authors[0]].filter(Boolean).join(' '), { fetchImpl, limit: 6 }).catch(() => null))?.books || [];
    // A name the catalogue spells otherwise can hide the book: the title alone, once.
    if (!works.length && authors.length) works = (await searchBooks(title, { fetchImpl, limit: 6 }).catch(() => null))?.books || [];
    const fits = works.filter((w) => sameTitle(w.title, title) && (!authors.length || !w.authors.length || sharesAuthor(w.authors, authors)));
    // The very title first; one that only begins the same way (a box set, a companion) when there is none.
    const exact = fits.filter((w) => plain(w.title) === plain(title));
    items = (exact.length ? exact : fits).slice(0, 3).map(foundBook);
  }
  return { form, items };
}

export async function scanItem(u, b, { fetchImpl = fetch } = {}) {
  const space = ownSpace(u, b.space);
  if (space.kind === 'coins' || NATURE_KINDS.includes(space.preset)) fail('wrong_collection', 409);
  const lang = LANG_NAMES[b.lang] ? b.lang : 'en';
  const ocrText = str(b.ocrText || '', 2000, false);
  const barcode = str(b.barcode || '', 32, false);
  const started = Date.now();

  // Level 1: Zero-AI free catalog cascade when barcode / LEGO set number is available.
  if (!b.forceAi && (barcode || ocrText)) {
    const free = await tryFreeCascade(space, barcode, ocrText, fetchImpl);
    if (free) {
      return {
        status: 'read',
        via: free.via,
        provider: null,
        form: free.form,
        ...(free.item ? { items: [{ ...free.item, sure: true }] } : {}),
        summary: free.summary,
        read: null,
        ms: Date.now() - started,
      };
    }
  }

  // Level 2: Vision AI fallback (requires consent + configured provider).
  requireAiConsent(u);
  if (!visionEnabled()) fail('ai_unavailable', 503);
  const images = [photoOf(b.image), ...(b.image2 ? [photoOf(b.image2)] : [])];
  limit(u);
  const fields = all('SELECT key,label,type,unit,options,private,retired FROM space_fields WHERE space_id=? ORDER BY position,key', space.id);
  const book = space.preset === 'books';
  let read = null;
  try {
    read = await visionJson(book ? BOOK_SYSTEM : ITEM_SYSTEM, book ? bookPrompt(ocrText) : buildPrompt(space, fields, lang, ocrText, barcode), images, {
      fetchImpl,
      timeout: 40000,
      // What each call cost, so the price of a photo can be read from the server's log (no content, no member).
      usage: (x) => console.log('item-scan ai', activeVisionProvider(), x.model, 'in=' + x.input, 'out=' + x.output, 'preset=' + (space.preset || 'custom')),
    });
  } catch (err) {
    console.error('item-scan', err.message);
  }
  if (!read) return { status: 'failed', via: 'ai', provider: activeVisionProvider(), form: {}, read: null, ms: Date.now() - started };
  if (book) {
    const { form, items } = await bookRead(read, fields, fetchImpl);
    return {
      status: Object.keys(form).length || items.length ? 'read' : 'empty',
      via: 'ai',
      provider: activeVisionProvider(),
      form,
      items,
      summary: [form.title, form.f_author, form.year_from].filter(Boolean).join(' · '),
      read,
      ms: Date.now() - started,
    };
  }
  const ms = Date.now() - started;
  const form = mapForm(read, fields);
  return {
    status: Object.keys(form).length ? 'read' : 'empty',
    via: 'ai',
    provider: activeVisionProvider(),
    form,
    summary: [form.title, form.year_from, form.country].filter(Boolean).join(' · '),
    read,
    ms,
  };
}

register({
  'GET items/scan': {
    auth: 'user',
    fn: ({ u, user }) => ({
      enabled: visionEnabled() && !!user?.password && hasAiConsent(u),
      provider: activeVisionProvider(),
      consent: hasAiConsent(u),
      member: !!user?.password,
    }),
  },
  'POST items/scan': {
    auth: 'member',
    fn: ({ u, b }) => {
      lookupLimit(u);
      return scanItem(u, { ...b, lang: str(String(b.lang || 'en'), 2) });
    },
  },
});
