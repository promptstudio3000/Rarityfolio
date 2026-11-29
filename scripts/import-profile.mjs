// Import only exact public ownership matches. Unmapped source entries remain private and inspectable.
import { readFileSync } from 'node:fs';
import { all, db, one, run, transaction, changeQuantity, url } from '../server/db.mjs';
const [handle, path] = process.argv.slice(2);
const source = JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'));
const account = one(
  'SELECT u.id,p.provider_id FROM users u JOIN external_profiles p ON p.user_id=u.id WHERE u.handle=?',
  handle,
);
if (!account || account.provider_id !== String(source.provider_id))
  throw Error('Profile association mismatch');
const norm = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/♀/g, 'female')
    .replace(/♂/g, 'male')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const number = (s) =>
  String(s || '')
    .toUpperCase()
    .split('/')[0]
    .replace(/\s+/g, '')
    .replace(/^(\D*)0+(?=\d)/, '$1');
const sets = all('SELECT * FROM sets');
const bySet = new Map(sets.map((s) => [norm(s.name), s.id]));
const aliases = {
  'Mega Evolution Energies': 'mee',
  'Scarlet & Violet Energies': 'sve',
  'Sword & Shield Black Star Promos': 'swshp',
  'Scarlet & Violet Black Star Promos': 'svp',
  'Mega Evolution Black Star Promos': 'mep',
  'Sword & Shield Promos': 'swshp',
  'Scarlet & Violet Promos': 'svp',
  'Mega Evolution Promos': 'mep',
  'Scarlet & Violet—151': 'sv03.5',
  'Celebrations: Classic Collection': 'cel25cc',
  '30th Celebration Classic Collection': '30th-c',
};
for (const [s, id] of Object.entries(aliases)) bySet.set(norm(s), id);
const candidates = new Map();
for (const card of all('SELECT id,set_id,number,name FROM cards')) {
  const key = [card.set_id, number(card.number), norm(card.name)].join('|');
  const list = candidates.get(key) || [];
  list.push(card.id);
  candidates.set(key, list);
}
const prints = new Map();
for (const p of all('SELECT id,card_id,variant,edition FROM printings')) {
  const list = prints.get(p.card_id) || [];
  list.push(p);
  prints.set(p.card_id, list);
}
const types = {
  Normal: 'Normal',
  'Non-holo': 'Normal',
  'Normal Holo': 'Holo',
  Holo: 'Holo',
  'Reverse Holo': 'Reverse',
  'Cosmos Holo': 'Cosmos',
  'Cosmos Reverse Holo': 'Cosmos Reverse',
  'Poké Ball Reverse Holo': 'Poké Ball',
  'Master Ball Reverse Holo': 'Master Ball',
  'Energy Reverse Holo': 'Energy Ball',
  Prerelease: 'Prerelease',
  'Prerelease (Staff)': 'Prerelease Staff',
  GameStop: 'GameStop stamped',
  'EB Games': 'EB Games stamped',
  '7-Eleven': '7-Eleven stamped',
};
const foils = {
  'Love Ball Reverse Holo': 'loveball',
  'Quick Ball Reverse Holo': 'quickball',
  'Friend Ball Reverse Holo': 'friendball',
  'Dusk Ball Reverse Holo': 'duskball',
  'Tinsel Holo': 'tinsel',
};
const stamps = {
  'Pokémon Center': 'pokemon-center',
  '30th Anniversary': '30th-anniversary',
  '25th Anniversary': '25th-celebration',
};
function match(c, row) {
  const verified = one(
    'SELECT printing_id FROM collector_bindings WHERE source_card=? AND source_variant=? AND source_lang=? AND label=?',
    String(c.id),
    row.variant_id,
    row.language_id,
    row.variant,
  );
  if (verified) return [verified.printing_id, 'matched'];
  if (row.language_id !== 1) return [null, 'language'];
  const set = bySet.get(norm(c.set));
  if (!set) return [null, 'set'];
  let num = number(c.number),
    setsToCheck = [set];
  const gallery = /^(TG|GG|SV)\d/.exec(num);
  if (gallery) setsToCheck.push(set + gallery[1].toLowerCase());
  if (set === 'cel25') setsToCheck.push('cel25cc');
  if (set === 'swshp' && /^\d+$/.test(num)) num = 'SWSH' + num;
  const ids = setsToCheck.flatMap((s) => candidates.get([s, num, norm(c.name)].join('|')) || []);
  if (ids.length !== 1) return [null, 'card'];
  const opts = prints.get(ids[0]) || [],
    type = types[row.variant];
  let selected = [];
  if (type) {
    selected = opts.filter(
      (p) =>
        p.variant === type &&
        ([
          'Prerelease',
          'Prerelease Staff',
          'GameStop stamped',
          'EB Games stamped',
          '7-Eleven stamped',
        ].includes(type) ||
          !p.edition),
    );
  } else if (foils[row.variant]) {
    selected = opts.filter(
      (p) =>
        p.edition === foils[row.variant] &&
        p.variant === (row.variant === 'Tinsel Holo' ? 'Holo' : 'Reverse'),
    );
  } else if (stamps[row.variant]) {
    selected = opts.filter(
      (p) => p.variant === 'Stamped' && p.edition.split(' · ').includes(stamps[row.variant]),
    );
  }
  if (!selected.length && /^Trick or Trade 20[0-9]{2}$/.test(row.variant)) {
    const year = row.variant.slice(-4);
    selected = opts.filter(
      (p) => p.variant === 'Trick or Trade' && p.edition.split(' · ').includes(year),
    );
  }
  if (!selected.length && row.variant.startsWith('Play! Pokémon Prize Pack, ')) {
    const finish = row.variant.slice('Play! Pokémon Prize Pack, '.length);
    selected = opts.filter((p) => {
      if (p.variant !== 'Prize Pack') return false;
      const tag = p.edition.toLowerCase().split(' · ');
      if (finish === 'Cosmos Holo') return tag.includes('cosmos holo') || tag.includes('cosmos');
      if (finish === 'Non-holo')
        return tag.includes('normal') && !tag.some((v) => v.includes('holo'));
      if (finish === 'Holo')
        return (
          tag.includes('holo') && !tag.some((v) => v.includes('cosmos') || v.includes('reverse'))
        );
      return false;
    });
  }
  if (!selected.length && norm(row.variant) === norm(c.set + ' Stamp')) {
    selected = opts.filter(
      (p) => p.variant === 'Stamped' && /^(normal|holo|reverse) · set-logo$/.test(p.edition),
    );
  }
  if (
    !selected.length &&
    (row.variant === 'Normal Holo' || row.variant === 'Holo') &&
    opts.length === 1 &&
    opts[0].variant === 'Holo' &&
    ['gold', 'rainbow', 'full-art', 'texture'].includes(opts[0].edition)
  )
    selected = opts;
  if (selected.length === 1) return [selected[0].id, 'matched'];
  return [null, 'variant'];
}
transaction(() => {
  let album = one('SELECT id FROM albums WHERE user_id=? AND name=?', account.id, 'TCG Collector');
  if (!album) {
    const r = run('INSERT INTO albums(user_id,name) VALUES(?,?)', account.id, 'TCG Collector');
    album = { id: Number(r.lastInsertRowid) };
  }
  for (const c of source.cards) {
    const u = new URL(url(c.source));
    if (
      u.hostname !== 'www.tcgcollector.com' ||
      !u.pathname.startsWith('/cards/' + c.id + '/') ||
      u.searchParams.get('viewUser') !== account.provider_id
    )
      throw Error('Invalid public source URL');
    for (const row of c.rows) {
      if (
        !Number.isSafeInteger(row.qty) ||
        row.qty < 1 ||
        !Number.isSafeInteger(row.variant_id) ||
        !Number.isSafeInteger(row.language_id)
      )
        throw Error('Invalid source entry');
      const key = [account.id, c.id, row.variant_id, row.language_id];
      const old = one(
        'SELECT printing_id,qty,remaining,reason FROM external_item_progress WHERE user_id=? AND source_card=? AND source_variant=? AND source_lang=?',
        ...key,
      );
      if (old && old.qty !== row.qty)
        throw Error('Source quantity changed. Review before importing again.');
      if (old && (old.printing_id || old.reason === 'matched' || old.remaining !== old.qty))
        continue;
      const [pid, reason] = match(c, row);
      if (pid) changeQuantity(account.id, pid, album.id, row.qty);
      run(
        'INSERT INTO external_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,source_card,source_variant,source_lang) DO UPDATE SET name=excluded.name,set_name=excluded.set_name,number=excluded.number,printing_id=excluded.printing_id,reason=excluded.reason',
        ...key,
        c.name,
        c.set,
        c.number,
        row.variant,
        row.qty,
        c.source,
        pid,
        reason,
      );
    }
  }
});
console.log(
  all(
    'SELECT reason,count(*) entries,count(DISTINCT source_card) cards,sum(qty) copies FROM external_items WHERE user_id=? GROUP BY reason',
    account.id,
  ),
);
db.close();
