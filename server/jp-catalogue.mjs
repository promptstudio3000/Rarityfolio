// Japanese cards in the main catalogue (agreed 25. 11. 2026).
// data/jp-catalog.json.gz (scripts/build-jp-catalog.mjs, TCGdex) is loaded by seed() into the
// main tables: set "ja-SV2a", card "ja-SV2a-006", printing "ja-SV2a-006:Holo:" with lang 'ja'.
// set_langs flags the language of a set; every query that must leave Japanese cards out while
// the collector has them switched off uses the SQL function lang_hidden(id) (set, card or printing id).
// The switch is per device (public/ui.js jpOn): the client sends X-Pokelandia-Jp: 1 and the
// server runs the request inside withLanguages(); without it (default, background jobs, tests
// calling functions directly) Japanese sets count as hidden.
import { db, one, all, run, transaction, withLanguages, jpShown } from './db.mjs';

export { withLanguages, jpShown };
export const JA_PREFIX = 'ja-';
// Every Japanese set, card and printing id starts with "ja-" (no English TCGdex id does), so the
// check needs no lookup and works on any of the three; set_langs is the stored language flag.
// The SQL function lang_hidden(id) is registered in db.mjs.
export const isJa = (id) => typeof id === 'string' && id.startsWith(JA_PREFIX);
/** SQL condition keeping a row whose set/card/printing id column is `col` unless it is hidden. */
export const visible = (col) => `lang_hidden(${col})=0`;

// TCGdex series ids → readable series names; " · JP" keeps them apart from the English series.
const SERIES = {
  PMCG: 'Pocket Monsters Card Game',
  neo: 'Neo',
  VS: 'VS',
  web: 'Web',
  e: 'e-Card',
  ADV: 'ADV',
  PCG: 'PCG',
  L: 'LEGEND',
  BW: 'Black & White',
  XY: 'XY',
  XYb: 'XY BREAK',
  SM: 'Sun & Moon',
  S: 'Sword & Shield',
  SV: 'Scarlet & Violet',
  M: 'Mega',
};
export const seriesName = (id, fallback) => (SERIES[id] || fallback || id || 'Japanese') + ' · JP';
// jp_holdings variants → catalogue variants (vocabulary in importer.mjs).
export const VARIANT_OF = { normal: 'Normal', holo: 'Holo', reverse: 'Reverse', firstEdition: '1st Edition' };
export const jaSet = (id) => JA_PREFIX + id;
export const jaCard = (id) => JA_PREFIX + id;
export const jaPrinting = (card, variant) => jaCard(card) + ':' + VARIANT_OF[variant] + ':';
const API = 'https://api.tcgdex.net/v2/ja/';
const ASSET = /^https:\/\/assets\.tcgdex\.net\/ja\/[A-Za-z0-9/._-]+$/;
// Pictures from the official Japanese database (scripts/fetch-pcc-cards.mjs) are full .jpg URLs.
const PCC = /^https:\/\/www\.pokemon-card\.com\/assets\/images\/card_images\/large\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.jpg$/;
const imageUrl = (image) => (typeof image !== 'string' ? null : ASSET.test(image) ? image + '/low.webp' : PCC.test(image) ? image : null);

/** seed() handler for jp-catalog.json.gz: upserts the Japanese sets, cards, printings and prices. */
export function loadJpCatalogue(raw) {
  transaction(() => {
    for (const v of Object.values(VARIANT_OF)) run('INSERT OR IGNORE INTO variants VALUES(?)', v);
    const seriesOf = new Map();
    for (const s of raw.series || []) for (const id of s.sets || []) seriesOf.set(id, s);
    const known = new Set();
    for (const s of raw.sets || []) {
      const serie = seriesOf.get(s.id) || (raw.series || []).find((x) => x.id === s.series);
      run(
        `INSERT INTO sets VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,
         series=excluded.series,released=excluded.released,logo=excluded.logo,source=excluded.source`,
        jaSet(s.id),
        s.id,
        s.name || s.id,
        seriesName(serie?.id || s.series, serie?.name),
        s.released || '',
        typeof s.logo === 'string' && /^https:\/\/assets\.tcgdex\.net\//.test(s.logo) ? s.logo : null,
        API + 'sets/' + encodeURIComponent(s.id),
      );
      run("INSERT INTO set_langs(set_id,lang) VALUES(?,'ja') ON CONFLICT(set_id) DO UPDATE SET lang='ja'", jaSet(s.id));
      known.add(s.id);
    }
    for (const [id, set, number, name, image, rarity, , , variants, price] of raw.cards || []) {
      if (!known.has(set)) continue;
      const source = API + 'cards/' + encodeURIComponent(id);
      run(
        `INSERT INTO cards VALUES(?,?,?,?,?,'',?,?) ON CONFLICT(id) DO UPDATE SET set_id=excluded.set_id,number=excluded.number,
         name=excluded.name,rarity=excluded.rarity,image=excluded.image,source=excluded.source`,
        jaCard(id),
        jaSet(set),
        String(number ?? ''),
        name || String(number ?? id),
        rarity || '',
        imageUrl(image),
        source,
      );
      const list = (variants?.length ? variants : ['normal']).filter((v) => VARIANT_OF[v]);
      for (const v of list) {
        const pid = jaPrinting(id, v);
        run("INSERT OR IGNORE INTO printings(id,card_id,variant,edition,lang,source,rule_id) VALUES(?,?,?,'','ja',?,NULL)", pid, jaCard(id), VARIANT_OF[v], source);
        run('INSERT OR IGNORE INTO jp_printings(printing_id,jp_card,jp_variant) VALUES(?,?,?)', pid, id, v);
        // Cardmarket trend via TCGdex is per card, so every printing of the card carries it.
        if (price?.eur > 0 && /^\d{4}-\d{2}-\d{2}$/.test(price.at || ''))
          run(
            `INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,'EUR',?,?,NULL)
             ON CONFLICT DO UPDATE SET amount=excluded.amount`,
            pid,
            price.eur,
            price.at,
            source,
          );
      }
    }
  });
}
/** Loader version: bump when loadJpCatalogue writes the same data differently. */
export const JP_LOADER = 'jp-loader-1';

/**
 * Carries jp_holdings (the collection of the former separate Japanese tab) into holdings, into
 * the collector's first binder. jp_merged remembers the quantity carried, so a rerun only moves
 * a difference (an older release may have changed jp_holdings after a rollback). Cards missing
 * from the catalogue stay in jp_holdings and are retried next time.
 */
export function mergeJpHoldings() {
  return transaction(() => {
    const rows = all(`SELECT coalesce(j.user_id,m.user_id) user_id,coalesce(j.card_id,m.card_id) card_id,coalesce(j.variant,m.variant) variant,
      coalesce(j.qty,0) qty,coalesce(m.qty,0) merged FROM jp_holdings j FULL JOIN jp_merged m USING(user_id,card_id,variant)
      WHERE coalesce(j.qty,0)<>coalesce(m.qty,0)`);
    let moved = 0;
    for (const r of rows) {
      const p = one('SELECT printing_id FROM jp_printings WHERE jp_card=? AND jp_variant=?', r.card_id, r.variant);
      if (!p || !one('SELECT 1 FROM users WHERE id=?', r.user_id)) continue;
      let delta = r.qty - r.merged;
      if (delta > 0) {
        const album =
          one('SELECT id FROM albums WHERE user_id=? ORDER BY id LIMIT 1', r.user_id)?.id ??
          Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", r.user_id).lastInsertRowid);
        run(
          `INSERT INTO holdings VALUES(?,?,?,?,?) ON CONFLICT(user_id,printing_id,album_id) DO UPDATE SET qty=min(999999,holdings.qty+excluded.qty),updated=excluded.updated`,
          r.user_id,
          p.printing_id,
          album,
          delta,
          new Date().toISOString(),
        );
      } else
        for (const h of all('SELECT album_id,qty FROM holdings WHERE user_id=? AND printing_id=? ORDER BY album_id DESC', r.user_id, p.printing_id)) {
          if (!delta) break;
          const take = Math.min(h.qty, -delta);
          if (take === h.qty) run('DELETE FROM holdings WHERE user_id=? AND printing_id=? AND album_id=?', r.user_id, p.printing_id, h.album_id);
          else run('UPDATE holdings SET qty=qty-? WHERE user_id=? AND printing_id=? AND album_id=?', take, r.user_id, p.printing_id, h.album_id);
          delta += take;
        }
      if (r.qty) run('INSERT INTO jp_merged(user_id,card_id,variant,qty) VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET qty=excluded.qty,merged=CURRENT_TIMESTAMP', r.user_id, r.card_id, r.variant, r.qty);
      else run('DELETE FROM jp_merged WHERE user_id=? AND card_id=? AND variant=?', r.user_id, r.card_id, r.variant);
      moved++;
    }
    return moved;
  });
}

/**
 * Reverse of the integration, for a rollback to a release before schema 20: writes the current
 * Japanese holdings back to jp_holdings (sum over binders, at most 999 like the old table) and
 * removes the Japanese catalogue with everything that refers to it. scripts/jp-unmerge.mjs.
 */
export function unmergeJp({ keepCatalogue = false } = {}) {
  const report = { users: 0, rows: 0, removed: {} };
  transaction(() => {
    const held = all(`SELECT h.user_id,j.jp_card,j.jp_variant,min(999,sum(h.qty)) qty FROM holdings h JOIN jp_printings j ON j.printing_id=h.printing_id
      GROUP BY h.user_id,j.jp_card,j.jp_variant`);
    run('DELETE FROM jp_holdings WHERE EXISTS(SELECT 1 FROM jp_printings j WHERE j.jp_card=jp_holdings.card_id AND j.jp_variant=jp_holdings.variant)');
    for (const h of held) run('INSERT OR REPLACE INTO jp_holdings(user_id,card_id,variant,qty) VALUES(?,?,?,?)', h.user_id, h.jp_card, h.jp_variant, h.qty);
    report.users = new Set(held.map((h) => h.user_id)).size;
    report.rows = held.length;
    run('DELETE FROM jp_merged');
  });
  if (keepCatalogue) return report;
  const fk = one('PRAGMA foreign_keys').foreign_keys;
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    transaction(() => {
      const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
      const core = ['set_langs', 'jp_printings', 'printings', 'cards', 'sets'];
      for (const t of tables.filter((x) => !core.includes(x))) {
        const cols = all(`PRAGMA table_info("${t}")`).map((c) => c.name);
        for (const col of ['printing_id', 'card_id', 'set_id', 'give_id', 'want_id'].filter((c) => cols.includes(c))) {
          const n = run(`DELETE FROM "${t}" WHERE "${col}" LIKE 'ja-%'`).changes;
          if (n) report.removed[t] = (report.removed[t] || 0) + n;
        }
      }
      report.removed.set_langs = run("DELETE FROM set_langs WHERE set_id LIKE 'ja-%'").changes;
      report.removed.jp_printings = run('DELETE FROM jp_printings').changes;
      report.removed.printings = run("DELETE FROM printings WHERE id LIKE 'ja-%'").changes;
      report.removed.cards = run("DELETE FROM cards WHERE id LIKE 'ja-%'").changes;
      report.removed.sets = run("DELETE FROM sets WHERE id LIKE 'ja-%'").changes;
      run("DELETE FROM meta WHERE key='jp-catalog'");
    });
    report.orphans = all('PRAGMA foreign_key_check').length;
  } finally {
    db.exec('PRAGMA foreign_keys=' + (fk ? 'ON' : 'OFF'));
  }
  return report;
}
