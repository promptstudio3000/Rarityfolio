import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { all, one, run, transaction, hash, str, fail, url } from './db.mjs';
export const vocabulary = [
  'Normal',
  'Reverse',
  'Holo',
  'Cosmos',
  'Poké Ball',
  'Master Ball',
  'Prerelease',
  'Prerelease Staff',
  'Battle Academy',
  'Trick or Trade',
  'Holiday Calendar',
  'Energy Ball',
  'Cosmos Reverse',
  '7-Eleven stamped',
  'EB Games stamped',
  'GameStop stamped',
  'Prize Pack',
  'Stamped',
  // WotC-era print run; the edition field keeps finish and run details ("holo · shadowless").
  '1st Edition',
];
for (const label of vocabulary) run('INSERT OR IGNORE INTO variants VALUES(?)', label);
export function upsertSet(s) {
  run(
    'INSERT INTO sets VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,series=excluded.series,released=excluded.released,logo=excluded.logo,source=excluded.source',
    str(s.id),
    str(s.code),
    str(s.name),
    str(s.series),
    s.released || '',
    url(s.logo, true),
    url(str(s.source, 2048)),
  );
}
function mappedCard(source, external) {
  return (
    one('SELECT card_id FROM card_aliases WHERE source=? AND external_id=?', source, external)
      ?.card_id || external
  );
}
function rememberCard(source, external, target) {
  if (external === target) return;
  const old = mappedCard(source, external);
  if (old !== external && old !== target) fail('card_identity_conflict');
  run('INSERT OR IGNORE INTO card_aliases VALUES(?,?,?)', source, external, target);
}
function cardRow(row, feed) {
  const external = str(row.id),
    id = mappedCard(feed, external),
    set = str(row.set_id),
    number = str(row.number),
    name = str(row.name);
  if (!one('SELECT id FROM sets WHERE id=?', set)) fail('unmatched_set');
  const values = [
    id,
    set,
    number,
    name,
    str(row.rarity, 120, false),
    str(row.type, 120, false),
    url(row.image, true),
    url(str(row.source, 2048)),
  ];
  const old = one('SELECT * FROM cards WHERE id=?', id);
  if (!old) {
    const candidates = all(
      'SELECT id,image,source FROM cards WHERE set_id=? AND number=? AND name=?',
      set,
      number,
      name,
    );
    const matching = candidates.filter(
      (c) => c.source === values[7] || (values[6] && c.image === values[6]),
    );
    if (matching.length === 1) {
      rememberCard(feed, external, matching[0].id);
      return 'merged';
    }
    if (candidates.length) fail('card_identity_conflict');
  }
  if (external !== id) {
    if (old?.set_id !== set || old?.number !== number || old?.name !== name)
      fail('card_identity_conflict');
    return 'merged';
  }
  if (old && (old.set_id !== set || old.number !== number)) fail('card_identity_conflict');
  if (old && Object.values(old).every((v, i) => v === values[i])) return 'unchanged';
  run(
    'INSERT INTO cards VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,rarity=excluded.rarity,type=excluded.type,image=excluded.image,source=excluded.source',
    ...values,
  );
  return old ? 'updated' : 'new_cards';
}
export function printingRow(row, feed = '') {
  const card = one(
    'SELECT c.id,s.code FROM cards c JOIN sets s ON c.set_id=s.id WHERE c.id=?',
    mappedCard(feed, str(row.card_id)),
  );
  if (!card) fail('unmatched_card');
  if (!row.variant || row.variant === 'unknown') fail('unknown');
  if (row.status === 'needs_review' || row.status === 'unknown') fail(row.status);
  const variant = str(row.variant);
  if (!one('SELECT id FROM variants WHERE id=?', variant)) fail('unrecognized_variant');
  if (variant === 'Energy Ball' && card.code !== 'ASC') fail('energy_ball_outside_asc');
  if (row.lang && row.lang !== 'en') fail('unsupported_language');
  const id = str(row.id, 500),
    edition = str(row.edition, 300, false);
  let evidence = row.source;
  if (row.rule_id) {
    const rule = one(
      'SELECT * FROM variant_rules WHERE id=? AND card_id=? AND variant=?',
      row.rule_id,
      card.id,
      variant,
    );
    if (!rule) fail('unapproved_rule');
    if (['Poké Ball', 'Master Ball'].includes(variant) && ['BLK', 'WHT'].includes(card.code))
      fail('card_evidence_required');
    evidence = rule.source;
  }
  if (!evidence) fail('missing_evidence');
  const source = url(evidence);
  const stable = one('SELECT * FROM printings WHERE id=?', id);
  if (
    stable &&
    (stable.card_id !== card.id || stable.variant !== variant || stable.edition !== edition)
  )
    fail('printing_identity_conflict');
  const same = one(
    'SELECT id FROM printings WHERE card_id=? AND variant=? AND edition=? AND lang=?',
    card.id,
    variant,
    edition,
    'en',
  );
  if (same && same.id !== id) return 'merged';
  if (stable && stable.source === source && (stable.rule_id || null) === (row.rule_id || null))
    return 'unchanged';
  run(
    'INSERT INTO printings VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET source=excluded.source,rule_id=excluded.rule_id',
    id,
    card.id,
    variant,
    edition,
    'en',
    source,
    row.rule_id || null,
  );
  return stable ? 'updated' : 'new_printings';
}
export function importRows(source, rows) {
  str(source, 2048);
  if (!Array.isArray(rows)) fail('invalid_import');
  return transaction(() => {
    const report = {
      new_cards: 0,
      new_printings: 0,
      updated: 0,
      merged: 0,
      unmatched: 0,
      errors: 0,
      unchanged: 0,
    };
    const job = Number(
      run("INSERT INTO imports(source,report) VALUES(?,'{}')", source).lastInsertRowid,
    );
    for (const [i, row] of rows.entries()) {
      const raw = JSON.stringify(row),
        key = String(row?.source_key || row?.id || hash(raw)),
        rid = hash(JSON.stringify([source, row?.kind, key]));
      let status,
        reason = '';
      try {
        const resolved = one(
          "SELECT raw,resolution,resolved_fingerprint FROM reviews WHERE id=? AND state='resolved'",
          rid,
        );
        if (resolved?.resolved_fingerprint === hash(raw)) status = 'unchanged';
        else if (resolved?.resolution && matchesMapping(JSON.parse(resolved.raw), row)) {
          validateTarget(row, resolved.resolution);
          status = 'merged';
        } else if (row?.kind === 'card') status = cardRow(row, source);
        else if (row?.kind === 'printing') status = printingRow(row, source);
        else if (row?.kind === 'review')
          fail(
            [row.status, row.reason, row.variant].includes('unknown') ? 'unknown' : 'needs_review',
          );
        else fail('invalid_row');
      } catch (e) {
        if (!e.status) throw e;
        reason = e.message;
        status =
          /unmatched|unknown|needs_review|evidence|conflict|variant|asc|rule|unsupported/.test(
            reason,
          )
            ? 'unmatched'
            : 'errors';
        run(
          "INSERT INTO reviews(id,source,source_key,reason,raw) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET reason=excluded.reason,raw=excluded.raw,state='open',resolution=NULL,resolved_fingerprint=NULL",
          rid,
          source,
          key,
          reason,
          raw,
        );
      }
      if (!reason)
        run(
          "UPDATE reviews SET state='resolved',resolved_fingerprint=? WHERE id=? AND state='open'",
          hash(raw),
          rid,
        );
      report[status]++;
      run('INSERT INTO import_rows VALUES(?,?,?,?,?,?)', job, i, key, status, raw, reason);
    }
    // Unresolved review cases of this source after the run, so repeated runs can be compared.
    report.open_reviews = one(
      "SELECT count(*) n FROM reviews WHERE source=? AND state='open'",
      source,
    ).n;
    run('UPDATE imports SET report=? WHERE id=?', JSON.stringify(report), job);
    return { job, ...report };
  });
}
function matchesMapping(previous, next) {
  // Preserve a reviewed source identity across metadata refreshes. Changed identity needs new evidence.
  if (JSON.stringify(previous.original) !== JSON.stringify(next.original)) return false;
  return ['kind', 'card_id', 'set_id', 'number', 'lang', 'variant', 'edition'].every(
    (key) => (previous[key] ?? '') === (next[key] ?? ''),
  );
}
function validateTarget(raw, target) {
  if (raw.kind === 'card') {
    const card = one('SELECT * FROM cards WHERE id=?', target);
    if (
      !card ||
      (raw.set_id && raw.set_id !== card.set_id) ||
      (raw.number && raw.number !== card.number)
    )
      fail('invalid_target');
  } else {
    const printing = one('SELECT * FROM printings WHERE id=?', target);
    if (
      !printing ||
      (raw.card_id && printing.card_id !== raw.card_id) ||
      (raw.lang && printing.lang !== raw.lang)
    )
      fail('invalid_target');
  }
}
export function resolveReview(id, target) {
  return transaction(() => {
    const row = one("SELECT * FROM reviews WHERE id=? AND state='open'", id);
    if (!row) fail('review_not_found', 404);
    const raw = JSON.parse(row.raw);
    validateTarget(raw, target);
    if (raw.kind === 'card' && raw.id) rememberCard(row.source, raw.id, target);
    run(
      "UPDATE reviews SET state='resolved',resolution=?,resolved_fingerprint=? WHERE id=?",
      target,
      hash(row.raw),
      id,
    );
    return { id, target };
  });
}
export function readData(file) {
  const bytes = readFileSync(file);
  return JSON.parse((file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString());
}
