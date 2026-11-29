import { one, run, db, transaction } from '../server/db.mjs';
import { reconcile, unidentified } from '../server/identification.mjs';
const [handle, providerId, confirmed = ''] = process.argv.slice(2);
const account = one(
  "SELECT u.id,e.provider_id FROM users u JOIN external_profiles e ON e.user_id=u.id AND e.provider='TCG Collector' WHERE u.handle=?",
  handle || '',
);
if (!account || (providerId && account.provider_id !== providerId))
  throw Error('Unknown linked account');
const result = transaction(() => {
  const assigned = reconcile(account.id);
  if (confirmed) {
    if (!providerId)
      throw Error('Explicitly confirmed card identities require the linked profile ID');
    for (const item of confirmed.split(',')) {
      const parts = /^(\d+)@([\w.-]+)$/.exec(item);
      if (!parts) throw Error('Invalid confirmed card and set');
      const [, source, set] = parts;
      const valid = one(
        'SELECT c.id FROM collector_review_cards b JOIN cards c ON c.id=b.card_id WHERE b.source_card=? AND c.set_id=?',
        source,
        set,
      );
      if (!valid) throw Error('Confirmation conflicts with catalogue');
      run(
        `INSERT OR IGNORE INTO source_album_cards(user_id,source_card,source_variant,source_lang,card_id,album_id)
        SELECT e.user_id,e.source_card,e.source_variant,e.source_lang,?,a.id FROM external_item_progress e JOIN collector_review_notes n USING(source_card,source_variant,source_lang)
        JOIN albums a ON a.user_id=e.user_id AND a.name='TCG Collector' WHERE e.user_id=? AND e.source_card=? AND e.remaining>0`,
        valid.id,
        account.id,
        source,
      );
    }
  }
  return { assigned, remaining: unidentified(account.id).copies };
});
console.log(JSON.stringify(result));
db.close();
