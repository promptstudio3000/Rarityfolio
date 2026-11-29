import { one, run, str, url, fail } from './db.mjs';
import { upsertSet, importRows } from './importer.mjs';

// Catalogue corrections preserve the printing key referenced by albums, prices and trades.
export function applyCollectorCatalogue(data) {
  for (const label of data.variants)
    run('INSERT OR IGNORE INTO variants VALUES(?)', str(label, 120));
  for (const item of data.corrections) {
    const stored = one('SELECT card_id,variant,edition FROM printings WHERE id=?', item.id);
    if (!stored || stored.card_id !== item.card_id)
      throw Error('Missing printing to correct: ' + item.id);
    if (stored.edition === item.edition && stored.variant === item.variant) continue;
    if (stored.edition !== item.previous_edition || stored.variant !== item.previous_variant)
      throw Error('Printing changed since review: ' + item.id);
    run(
      'UPDATE printings SET variant=?,edition=?,source=? WHERE id=?',
      item.variant,
      item.edition,
      url(item.source),
      item.id,
    );
  }
  for (const set of data.sets) upsertSet(set);
  const result = importRows('TCG Collector EN supplemental catalogue', [
    ...data.cards.map((c) => ({ ...c, kind: 'card' })),
    ...data.printings.map((p) => ({ ...p, kind: 'printing' })),
  ]);
  if (result.errors || result.unmatched)
    throw Error('Supplemental catalogue import requires verification: ' + JSON.stringify(result));
  for (const b of data.bindings) {
    const target = one('SELECT card_id FROM printings WHERE id=?', b.printing_id);
    if (!target) throw Error('Unresolved binding target ' + b.printing_id);
    const previous = one(
      'SELECT printing_id FROM collector_bindings WHERE source_card=? AND source_variant=? AND source_lang=?',
      b.card_id,
      b.variant_id,
      b.language_id,
    );
    if (previous && previous.printing_id !== b.printing_id) fail('collector_binding_conflict');
    run(
      'INSERT INTO collector_bindings VALUES(?,?,?,?,?,?) ON CONFLICT(source_card,source_variant,source_lang) DO UPDATE SET label=excluded.label,source=excluded.source',
      b.card_id,
      b.variant_id,
      b.language_id,
      b.label,
      b.printing_id,
      url(b.source),
    );
  }
  for (const item of data.reviews || [])
    run(
      'INSERT INTO collector_review_notes VALUES(?,?,?,?,?) ON CONFLICT(source_card,source_variant,source_lang) DO UPDATE SET cs=excluded.cs,en=excluded.en',
      item.card_id,
      item.variant_id,
      item.language_id,
      str(item.cs, 800),
      str(item.en, 800),
    );
  for (const item of data.reviews || [])
    if (item.target_card)
      run(
        'INSERT INTO collector_review_cards VALUES(?,?) ON CONFLICT(source_card) DO UPDATE SET card_id=excluded.card_id',
        item.card_id,
        item.target_card,
      );
  for (const set of data.coverage)
    run(
      'INSERT INTO collector_set_coverage VALUES(?,?,?) ON CONFLICT(set_id) DO UPDATE SET complete=excluded.complete,source=excluded.source',
      set.id,
      Number(set.complete),
      url(set.source),
    );
}
