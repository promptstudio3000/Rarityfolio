// Measures automatic matching of the collection import on realistic exports built from a TCGCSV
// dump: TCGplayer rows with Product ID and Collectr rows without IDs (Collectr shows TCGplayer names).
// The answer key are the printings data/market-ids*.json.gz assign to TCGplayer products.
//
//   RARITYFOLIO_DB=/tmp/seeded.sqlite node scripts/measure-import.mjs TCGCSV_DIR [tag]
//
// Use a throwaway database that holds the full catalogue (e.g. a copy after `npm start` seeded it);
// the script adds a user and cancelled imports. Results go to runtime/measure-import-<tag>.json.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const [tcg, tag = 'run'] = process.argv.slice(2);
if (!tcg) throw Error('Pass a TCGCSV dump directory');
const { run, one, all } = await import(root + '/server/db.mjs');
const { addImportText } = await import(root + '/server/v2/imports.mjs');
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const gz = (f) => JSON.parse(gunzipSync(readFileSync(join(root, 'data', f))));

// Truth: printings the catalogue builders mapped to TCGplayer products and subtypes.
const truth = new Map();
const plainSub = { Normal: ['Normal'], Holo: ['Holofoil'], Reverse: ['Reverse Holofoil'] };
for (const rows of Object.values(gz('market-ids.json.gz')))
  for (const [card, variant, product] of rows)
    for (const s of plainSub[variant] || []) truth.set(product + '|' + s, card + ':' + variant + ':');
for (const rows of Object.values(gz('market-ids-exact.json.gz'))) for (const [printing, product, sub] of rows) truth.set(product + '|' + sub, printing);
const known = new Set(all('SELECT id FROM printings').map((p) => p.id));
for (const [k, v] of truth) if (!known.has(v)) truth.delete(k);

const groups = new Map(json(join(tcg, 'groups.json')).results.map((g) => [g.groupId, g]));
const rows = [];
for (const f of readdirSync(join(tcg, 'products'))) {
  const gid = Number(f.replace('.json', ''));
  const g = groups.get(gid);
  if (!g) continue;
  const prices = new Map();
  try {
    for (const p of json(join(tcg, 'prices', f)).results || []) {
      if (!prices.has(p.productId)) prices.set(p.productId, []);
      prices.get(p.productId).push(p.subTypeName);
    }
  } catch {}
  for (const p of json(join(tcg, 'products', f)).results || []) {
    const ext = Object.fromEntries((p.extendedData || []).map((e) => [e.name, e.value]));
    if (!ext.Number) continue; // sealed products and accessories
    for (const sub of prices.get(p.productId) || ['Normal'])
      rows.push({ product: p.productId, name: p.name, clean: p.cleanName, set: g.name, code: g.abbreviation || '', number: ext.Number, rarity: ext.Rarity || '', sub });
  }
}
const q = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
const csv = {
  tcgplayer: [
    'Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,Rarity,Product ID,SKU,Price,Price Each',
    (r) => [1, r.name, r.clean, r.set, r.number, r.code, r.sub, 'Near Mint', 'English', r.rarity, r.product, '', '1.00', '1.00'],
  ],
  collectr: [
    'Portfolio Name,Category,Set,Product Name,Card Number,Rarity,Variance,Grade,Card Condition,Average Cost Paid,Quantity,Market Price (As of 2026-11-20),Price Override,Watchlist,Date Added,Notes',
    (r) => ['Main', 'Pokemon', r.set, r.name, r.number, r.rarity, r.sub, 'Ungraded', 'Near Mint', '', 1, '1.00', '', 'false', '2026-01-01', ''],
  ],
};
const u = Number(run("INSERT INTO users(handle,password) VALUES(?, 'x')", 'measure' + Date.now()).lastInsertRowid);
run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", u);
const report = {};
const failures = {};
for (const [mode, [head, line]] of Object.entries(csv)) {
  const stats = { rows: 0, truth: 0, right: 0, wrong: 0, ambiguous: 0, unmatched: 0, skipped: 0, noTruthMatched: 0, noTruthOther: 0 };
  const fails = [];
  for (let i = 0; i < rows.length; i += 15000) {
    const chunk = rows.slice(i, i + 15000);
    const view = addImportText(u, { text: head + '\n' + chunk.map((r) => line(r).map(q).join(',')).join('\n') });
    const out = all('SELECT n,status,reason,printing_id FROM user_import_rows WHERE import_id=? ORDER BY n', view.id);
    out.forEach((o, j) => {
      const r = chunk[j];
      const t = truth.get(r.product + '|' + r.sub);
      stats.rows++;
      if (t) {
        stats.truth++;
        if (o.status === 'matched' && o.printing_id === t) stats.right++;
        else if (o.status === 'matched') {
          stats.wrong++;
          fails.push(['wrong', r.set, r.name, r.number, r.sub, o.reason, o.printing_id, t]);
        } else {
          stats[o.status]++;
          fails.push([o.status + ':' + o.reason, r.set, r.name, r.number, r.sub, '', '', t]);
        }
      } else if (o.status === 'matched') stats.noTruthMatched++;
      else stats.noTruthOther++;
    });
    run("UPDATE user_imports SET state='cancelled' WHERE id=?", view.id);
  }
  report[mode] = { ...stats, rightPct: +((100 * stats.right) / stats.truth).toFixed(2), wrongPct: +((100 * stats.wrong) / stats.truth).toFixed(2) };
  failures[mode] = fails;
}
console.log(JSON.stringify(report, null, 1));
for (const [mode, fails] of Object.entries(failures)) {
  const by = new Map();
  for (const f of fails) by.set(f[0], (by.get(f[0]) || 0) + 1);
  console.log(mode, 'failure kinds', [...by].sort((a, b) => b[1] - a[1]).slice(0, 10));
  const sets = new Map();
  for (const f of fails) sets.set(f[0] + ' | ' + f[1], (sets.get(f[0] + ' | ' + f[1]) || 0) + 1);
  console.log(mode, 'top sets', [...sets].sort((a, b) => b[1] - a[1]).slice(0, 25));
}
writeFileSync(join(root, 'runtime', `measure-import-${tag}.json`), JSON.stringify({ report, failures }, null, 0));
