// P1 · physical copies with optional details (condition, language, purchase price, date,
// origin, note, photo) on top of V1 holdings. holdings.qty remains the count of copies;
// copies without a row here are "copies without details".
import { one, all, run, transaction, str, int, fail, albumFor, changeQuantity, gameVisible } from '../db.mjs';
import { requireRoom } from '../storage.mjs';
import { register } from './routes.mjs';
import { traitIndex, speciesList, cardTraits } from './traits.mjs';

export const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
export const ORIGINS = ['shop', 'pack', 'trade', 'gift', 'other'];
export const CURRENCIES = ['CZK', 'EUR', 'USD'];
const LANGS = ['en', 'ja', 'de', 'fr', 'it', 'es', 'pt', 'ko', 'zh', 'nl', 'pl', 'ru', 'cs'];
const COLUMNS =
  'id,printing_id,album_id,condition,lang,price_amount,price_currency,acquired,origin,origin_note,note,grade_id,created,updated';

const opt = (value, list) => {
  if (value == null || value === '') return null;
  if (!list.includes(value)) fail('invalid_choice');
  return value;
};
function details(b) {
  const price = b.price == null || b.price === '' ? null : Number(String(b.price).replace(',', '.'));
  if (price != null && !(Number.isFinite(price) && price >= 0 && price < 1e9)) fail('invalid_price');
  const currency = price == null ? null : opt(b.currency || 'CZK', CURRENCIES);
  const acquired = b.acquired ? str(b.acquired, 10) : null;
  if (acquired && (!/^\d{4}-\d{2}-\d{2}$/.test(acquired) || Number.isNaN(Date.parse(acquired))))
    fail('invalid_date');
  if (acquired && acquired > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) fail('invalid_date');
  return {
    condition: opt(b.condition, CONDITIONS),
    lang: opt(b.lang, LANGS),
    price_amount: price == null ? null : Math.round(price * 100) / 100,
    price_currency: currency,
    acquired,
    origin: opt(b.origin, ORIGINS),
    origin_note: b.origin_note ? str(b.origin_note, 200, false) || null : null,
    note: b.note ? str(b.note, 1000, false) || null : null,
  };
}
const active = (u, printing, album) =>
  one(
    'SELECT count(*) n FROM copies WHERE user_id=? AND printing_id=? AND album_id=? AND removed IS NULL',
    u,
    printing,
    album,
  ).n;
const held = (u, printing, album) =>
  one('SELECT qty FROM holdings WHERE user_id=? AND printing_id=? AND album_id=?', u, printing, album)?.qty || 0;
function ownCopy(u, id) {
  const c = one(`SELECT ${COLUMNS},user_id FROM copies WHERE id=? AND removed IS NULL`, int(Number(id), 1, Number.MAX_SAFE_INTEGER));
  if (!c || c.user_id !== u) fail('copy_not_found', 404);
  return c;
}
function gradeFor(u, printing, id, copyId = null) {
  if (id == null || id === '') return null;
  const g = one('SELECT id FROM grades WHERE id=? AND user_id=? AND printing_id=?', Number(id), u, printing);
  if (!g) fail('grade_not_found', 404);
  const taken = one('SELECT id FROM copies WHERE grade_id=? AND removed IS NULL', g.id);
  if (taken && taken.id !== copyId) fail('grade_in_use', 409);
  return g.id;
}

/** Copies of one card grouped by printing and album, with the count still without details. */
export function cardCopies(u, cardId) {
  if (!one('SELECT id FROM cards WHERE id=?', str(cardId, 200))) fail('card_not_found', 404);
  const holdings = all(
    `SELECT h.printing_id,h.album_id,h.qty,a.name album,p.variant,p.edition,p.lang
     FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN albums a ON a.id=h.album_id AND a.user_id=h.user_id
     WHERE h.user_id=? AND p.card_id=? ORDER BY p.rowid,a.id`,
    u,
    cardId,
  );
  const rows = all(
    `SELECT ${COLUMNS},(SELECT 1 FROM copy_photos WHERE copy_id=copies.id) has_photo FROM copies
     WHERE user_id=? AND removed IS NULL AND printing_id IN (SELECT id FROM printings WHERE card_id=?) ORDER BY id`,
    u,
    cardId,
  );
  const grades = all(
    `SELECT g.id,g.company,g.grade,g.certificate,g.printing_id FROM grades g JOIN printings p ON p.id=g.printing_id
     WHERE g.user_id=? AND p.card_id=? ORDER BY g.id`,
    u,
    cardId,
  );
  const ix = traitIndex();
  const dex = ix.dexOf.get(cardId) || [];
  const species = speciesList();
  return {
    traits: {
      species: dex.map((d) => ({ dex: d, name: species.find((x) => x.dex === d)?.name || '#' + d })),
      illustrator: ix.artistOf.get(cardId) || null,
      // P10: the card's name in other languages (TCGdex), shown on the card page.
      ...(cardTraits()[cardId]?.names ? { names: cardTraits()[cardId].names } : {}),
    },
    holdings: holdings.map((h) => {
      const copies = rows.filter((c) => c.printing_id === h.printing_id && c.album_id === h.album_id);
      return { ...h, copies, without: Math.max(0, h.qty - copies.length) };
    }),
    grades,
  };
}

/** Creates details for an existing copy (add=false) or adds a new copy with details (add=true). */
export function saveCopy(u, b) {
  return transaction(() => {
    const d = details(b);
    if (b.id) {
      const c = ownCopy(u, b.id);
      const grade = b.grade === undefined ? c.grade_id : gradeFor(u, c.printing_id, b.grade, c.id);
      run(
        `UPDATE copies SET condition=?,lang=?,price_amount=?,price_currency=?,acquired=?,origin=?,origin_note=?,note=?,grade_id=?,updated=CURRENT_TIMESTAMP WHERE id=?`,
        d.condition,
        d.lang,
        d.price_amount,
        d.price_currency,
        d.acquired,
        d.origin,
        d.origin_note,
        d.note,
        grade,
        c.id,
      );
      return { id: c.id };
    }
    const printing = str(b.printing, 500);
    if (!one('SELECT id FROM printings WHERE id=?', printing)) fail('printing_not_found', 404);
    const album = albumFor(u, b.album ? int(Number(b.album), 1, Number.MAX_SAFE_INTEGER) : 0);
    if (b.add) changeQuantity(u, printing, album, 1);
    if (active(u, printing, album) >= held(u, printing, album)) fail('no_copy_without_details', 409);
    const grade = gradeFor(u, printing, b.grade);
    const id = Number(
      run(
        `INSERT INTO copies(user_id,printing_id,album_id,condition,lang,price_amount,price_currency,acquired,origin,origin_note,note,grade_id)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        u,
        printing,
        album,
        d.condition,
        d.lang,
        d.price_amount,
        d.price_currency,
        d.acquired,
        d.origin,
        d.origin_note,
        d.note,
        grade,
      ).lastInsertRowid,
    );
    return { id };
  });
}

/** Forgets the details of a copy, or (reduce=true) also removes the physical copy. */
export function removeCopy(u, b) {
  return transaction(() => {
    const c = ownCopy(u, b.id);
    if (b.reduce) {
      if (c.grade_id) fail('graded_copy', 409);
      run("UPDATE copies SET removed=CURRENT_TIMESTAMP,removed_reason='removed' WHERE id=?", c.id);
      changeQuantity(u, c.printing_id, c.album_id, -1);
    } else run('DELETE FROM copies WHERE id=?', c.id);
    return { ok: true };
  });
}

function savePhoto(u, b) {
  const c = ownCopy(u, b.id);
  if (b.photo == null) {
    run('DELETE FROM copy_photos WHERE copy_id=?', c.id);
    return { ok: true };
  }
  const buf = Buffer.from(str(b.photo, 1500000), 'base64');
  if (buf.length > 1000000) fail('too_large', 413);
  const jpg = buf[0] === 255 && buf[1] === 216 && buf[2] === 255,
    png = buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    webp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  const mime = jpg ? 'image/jpeg' : png ? 'image/png' : webp ? 'image/webp' : fail('invalid_image');
  const previous = one('SELECT length(bytes) size FROM copy_photos WHERE copy_id=?',c.id)?.size || 0;
  requireRoom(u, buf.length - previous);
  run(
    'INSERT INTO copy_photos VALUES(?,?,?) ON CONFLICT(copy_id) DO UPDATE SET mime=excluded.mime,bytes=excluded.bytes',
    c.id,
    mime,
    buf,
  );
  return { ok: true };
}

/** All copies of the collection, one row per physical copy (copies without details included). */
export function inventoryRows(u) {
  const holdings = all(
    `SELECT h.printing_id,h.album_id,h.qty,a.name album,p.variant,p.edition,p.lang printing_lang,
            c.id card_id,c.name,c.number,c.rarity,s.id set_id,s.code set_code,s.name set_name
     FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     JOIN albums a ON a.id=h.album_id AND a.user_id=h.user_id
     WHERE h.user_id=? ORDER BY s.released,s.id,c.number,p.variant,a.id`,
    u,
  );
  const copies = all(`SELECT ${COLUMNS} FROM copies WHERE user_id=? AND removed IS NULL ORDER BY id`, u);
  const grades = new Map(all('SELECT id,company,grade,certificate FROM grades WHERE user_id=?', u).map((g) => [g.id, g]));
  const byHolding = new Map();
  for (const c of copies) {
    const k = c.printing_id + '\u0000' + c.album_id;
    if (!byHolding.has(k)) byHolding.set(k, []);
    byHolding.get(k).push(c);
  }
  const out = [];
  for (const h of holdings) {
    const detailed = byHolding.get(h.printing_id + '\u0000' + h.album_id) || [];
    for (let i = 0; i < h.qty; i++) {
      const c = detailed[i] || {};
      const g = c.grade_id ? grades.get(c.grade_id) : null;
      out.push({
        set_code: h.set_code,
        set_name: h.set_name,
        number: h.number,
        name: h.name,
        rarity: h.rarity,
        variant: h.variant,
        edition: h.edition,
        language: c.lang || h.printing_lang,
        album: h.album,
        condition: c.condition || '',
        purchase_price: c.price_amount ?? '',
        currency: c.price_currency || '',
        acquired: c.acquired || '',
        origin: c.origin || '',
        origin_note: c.origin_note || '',
        note: c.note || '',
        grading_company: g?.company || '',
        grade: g?.grade || '',
        certificate: g?.certificate || '',
        card_id: h.card_id,
        printing_id: h.printing_id,
        copy_id: c.id || '',
      });
    }
  }
  return out;
}

export function toCsv(rows) {
  if (!rows.length) return '﻿';
  const head = Object.keys(rows[0]);
  const cell = (v) => {
    const s = String(v ?? '');
    // Neutralise spreadsheet formulas and quote anything with separators.
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? "'" + s : s;
    return /[",\n\r;]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  return '﻿' + [head, ...rows.map((r) => head.map((k) => r[k]))].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

function summary(u) {
  // Only the active game's copies (X-Collector-Game): the Kusy screen of Magic never lists a Pokémon copy.
  const game = gameVisible('printing_id');
  const totals = one(
    `SELECT coalesce(sum(qty),0) copies FROM holdings WHERE user_id=? AND ${game}`,
    u,
  );
  const described = one(
    `SELECT count(*) n,count(price_amount) priced,count(condition) conditioned,count(acquired) dated,
            (SELECT count(*) FROM copy_photos WHERE copy_id IN (SELECT id FROM copies WHERE user_id=? AND removed IS NULL AND ${game})) photos
     FROM copies WHERE user_id=? AND removed IS NULL AND ${game}`,
    u,
    u,
  );
  const cost = all(
    `SELECT price_currency currency,sum(price_amount) amount,count(*) n FROM copies
     WHERE user_id=? AND removed IS NULL AND price_amount IS NOT NULL AND ${game} GROUP BY price_currency ORDER BY price_currency`,
    u,
  );
  const conditions = all(
    `SELECT condition,count(*) n FROM copies WHERE user_id=? AND removed IS NULL AND condition IS NOT NULL AND ${game} GROUP BY condition`,
    u,
  );
  const recent = all(
    `SELECT k.id,k.condition,k.lang,k.price_amount,k.price_currency,k.acquired,k.origin,k.updated,
            p.variant,p.edition,c.id card_id,c.name,c.number,s.code set_code,
            (SELECT 1 FROM copy_photos WHERE copy_id=k.id) has_photo
     FROM copies k JOIN printings p ON p.id=k.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     WHERE k.user_id=? AND k.removed IS NULL AND ${gameVisible('k.printing_id')} ORDER BY k.updated DESC,k.id DESC LIMIT 60`,
    u,
  );
  return { copies: totals.copies, ...described, cost, conditions, recent };
}

function requestPrinting(u, b) {
  const card = str(b.card, 200);
  if (!one('SELECT id FROM cards WHERE id=?', card)) fail('card_not_found', 404);
  if (one("SELECT count(*) n FROM printing_requests WHERE user_id=? AND state='open'", u).n >= 20)
    fail('too_many_requests', 429);
  const evidence = b.evidence ? str(b.evidence, 500, false) : '';
  if (evidence && !/^https:\/\/\S+$/.test(evidence)) fail('invalid_url');
  const id = run(
    'INSERT INTO printing_requests(user_id,card_id,variant,edition,lang,evidence,note) VALUES(?,?,?,?,?,?,?)',
    u,
    card,
    str(b.variant, 80),
    str(b.edition || '', 80, false),
    opt(b.lang || 'en', LANGS),
    evidence,
    str(b.note || '', 1000, false),
  ).lastInsertRowid;
  return { id: Number(id) };
}

register({
  'GET copies': { auth: 'user', fn: ({ u, q }) => cardCopies(u, q.card || '') },
  'POST copy': { auth: 'user', fn: ({ u, b }) => saveCopy(u, b) },
  'POST copy-remove': { auth: 'user', fn: ({ u, b }) => removeCopy(u, b) },
  'POST copy-photo': { auth: 'user', fn: ({ u, b }) => savePhoto(u, b) },
  'GET copy-photo': {
    auth: 'user',
    fn: ({ u, q, res }) => {
      const c = ownCopy(u, q.id);
      const pic = one('SELECT mime,bytes FROM copy_photos WHERE copy_id=?', c.id);
      if (!pic) fail('not_found', 404);
      res.writeHead(200, { 'Content-Type': pic.mime, 'Cache-Control': 'private, no-store' });
      res.end(Buffer.from(pic.bytes));
    },
  },
  'GET copies-summary': { auth: 'user', fn: ({ u }) => summary(u) },
  'GET export': {
    auth: 'user',
    fn: ({ u, q, res }) => {
      const rows = inventoryRows(u);
      const day = new Date().toISOString().slice(0, 10);
      if (q.format === 'json') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="rarityfolio-sbirka-${day}.json"`,
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({ exported: new Date().toISOString(), copies: rows }, null, 1));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="rarityfolio-sbirka-${day}.csv"`,
        'Cache-Control': 'no-store',
      });
      res.end(toCsv(rows));
    },
  },
  'POST printing-request': { auth: 'user', fn: ({ u, b }) => requestPrinting(u, b) },
  'GET printing-requests': {
    auth: 'admin',
    fn: () =>
      all(
        `SELECT r.*,c.name,c.number,s.code set_code,u.handle FROM printing_requests r
         JOIN cards c ON c.id=r.card_id JOIN sets s ON s.id=c.set_id JOIN users u ON u.id=r.user_id
         WHERE r.state='open' ORDER BY r.id LIMIT 200`,
      ),
  },
  'POST printing-request-resolve': {
    auth: 'admin',
    fn: ({ b }) => {
      const state = opt(b.state, ['accepted', 'rejected']);
      run(
        "UPDATE printing_requests SET state=?,resolved=CURRENT_TIMESTAMP WHERE id=? AND state='open'",
        state,
        int(Number(b.id), 1, Number.MAX_SAFE_INTEGER),
      );
      return { ok: true };
    },
  },
});
