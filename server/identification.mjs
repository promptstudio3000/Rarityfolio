import { all, one, run, transaction, str, int, fail, albumFor, changeQuantity } from './db.mjs';
const keyFields = 'user_id=? AND source_card=? AND source_variant=? AND source_lang=?';

export function unidentified(user, query = {}) {
  const search = str(query.q, 120, false);
  const term = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
  const clause =
    'user_id=? AND remaining>0' +
    (search
      ? " AND (name LIKE ? ESCAPE '\\' OR set_name LIKE ? ESCAPE '\\' OR number LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')"
      : '');
  const args = search ? [user, term, term, term, term] : [user];
  const stats = one(
    'SELECT count(*) entries,coalesce(sum(remaining),0) copies FROM external_item_progress WHERE ' +
      clause,
    ...args,
  );
  const limit = 20,
    pages = Math.max(1, Math.ceil(stats.entries / limit));
  const page = Math.min(pages, int(Number(query.page || 1), 1, 100000));
  const rows = all(
    'SELECT source_card,source_variant,source_lang,name,set_name,number,label,remaining,qty,reason,url FROM external_item_progress WHERE ' +
      clause +
      ' ORDER BY set_name,name,number,source_card,source_variant,source_lang LIMIT ? OFFSET ?',
    ...args,
    limit,
    (page - 1) * limit,
  );
  return { ...stats, rows, page, pages };
}

function sourceKey(user, row) {
  const card = str(row.source_card, 48);
  return [user, card, int(row.source_variant, 1, 2147483647), int(row.source_lang, 1, 2147483647)];
}

export function sourceItem(user, query) {
  const key = sourceKey(user, {
    ...query,
    source_variant: Number(query.source_variant),
    source_lang: Number(query.source_lang),
  });
  const row = one(
    'SELECT e.*,n.cs AS review_cs,n.en AS review_en,(SELECT card_id FROM collector_review_cards WHERE source_card=e.source_card) AS target_card FROM external_item_progress e LEFT JOIN collector_review_notes n USING(source_card,source_variant,source_lang) WHERE ' +
      keyFields.replaceAll('source_', 'e.source_'),
    ...key,
  );
  if (!row) fail('source_item_not_found', 404);
  return row;
}
// Recording the source decision and adding the physical copies are one atomic operation.
export function assignSource(user, input, method = 'manual') {
  const key = sourceKey(user, input),
    pid = str(input.printing, 500),
    album = int(input.album, 1, Number.MAX_SAFE_INTEGER);
  const amount = int(input.qty, 1, 999999),
    request = str(input.request_key, 140);
  return transaction(() => {
    const retry = one(
      'SELECT * FROM external_allocations WHERE user_id=? AND request_key=?',
      user,
      request,
    );
    if (retry) {
      if (
        retry.source_card !== key[1] ||
        retry.source_variant !== key[2] ||
        retry.source_lang !== key[3] ||
        retry.printing_id !== pid ||
        retry.album_id !== album ||
        retry.qty !== amount ||
        retry.method !== method
      )
        fail('assignment_changed', 409);
      return { ok: true, qty: amount };
    }
    const row = one('SELECT remaining,qty FROM external_item_progress WHERE ' + keyFields, ...key);
    if (!row) fail('source_item_not_found', 404);
    if (
      amount > row.remaining ||
      (input.expected_remaining !== undefined && row.remaining !== input.expected_remaining)
    )
      fail('assignment_changed', 409);
    albumFor(user, album);
    changeQuantity(user, pid, album, amount);
    run(
      'INSERT INTO external_allocations(user_id,source_card,source_variant,source_lang,request_key,printing_id,album_id,qty,method) VALUES(?,?,?,?,?,?,?,?,?)',
      ...key,
      request,
      pid,
      album,
      amount,
      method,
    );
    if (amount === row.remaining) {
      const ids = all(
        'SELECT DISTINCT printing_id FROM external_allocations WHERE ' + keyFields,
        ...key,
      );
      run(
        "UPDATE external_items SET reason='matched',printing_id=? WHERE " + keyFields,
        ids.length === 1 ? ids[0].printing_id : null,
        ...key,
      );
    }
    return { ok: true, qty: amount };
  });
}

export function reconcile(user) {
  return transaction(() => {
    const rows = all(
      `SELECT e.*, b.printing_id AS target FROM external_item_progress e JOIN collector_bindings b USING(source_card,source_variant,source_lang)
       WHERE e.user_id=? AND e.remaining>0 AND e.remaining=e.qty AND b.label=e.label
       AND NOT EXISTS(SELECT 1 FROM external_allocations a WHERE a.user_id=e.user_id AND a.source_card=e.source_card AND a.source_variant=e.source_variant AND a.source_lang=e.source_lang)
       ORDER BY e.source_card,e.source_variant`,
      user,
    );
    if (!rows.length) return { rows: 0, copies: 0 };
    run('INSERT OR IGNORE INTO albums(user_id,name) VALUES(?,?)', user, 'TCG Collector');
    const album = one('SELECT id FROM albums WHERE user_id=? AND name=?', user, 'TCG Collector').id;
    let copies = 0;
    for (const row of rows) {
      assignSource(
        user,
        {
          ...row,
          printing: row.target,
          qty: row.remaining,
          album,
          request_key: ['tcgc', row.source_card, row.source_variant, row.source_lang].join(':'),
        },
        'verified',
      );
      copies += row.remaining;
    }
    return { rows: rows.length, copies };
  });
}
