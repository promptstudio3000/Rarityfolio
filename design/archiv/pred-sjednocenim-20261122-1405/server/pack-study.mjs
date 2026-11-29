import { readFileSync } from 'node:fs';
import { one } from './db.mjs';
const studies = JSON.parse(readFileSync(new URL('../data/pack-studies.json', import.meta.url)));

export function targetEstimates(user, product) {
  const targets = [];
  for (const study of studies) {
    const packs = (product.packs || [])
      .filter((p) => p.set_id === study.set_id)
      .reduce((n, p) => n + p.count, 0);
    if (!Number.isInteger(packs) || packs <= 0) continue;
    // The source reconstructs pooled opening counts. Within each tier, the model assumes equal card odds.
    const p =
      study.per_pack_probability ?? study.observations / study.packs_sampled / study.numbers.length;
    for (const number of study.numbers) {
      const card = one(
        'SELECT id,name FROM cards WHERE set_id=? AND number=?',
        study.set_id,
        number,
      );
      if (!card) continue;
      const owned = one(
        'SELECT coalesce(sum(h.qty),0) n FROM holdings h JOIN printings v ON h.printing_id=v.id WHERE h.user_id=? AND v.card_id=?',
        user,
        card.id,
      ).n;
      const price = one(
        "SELECT v.amount,v.currency,v.observed,v.source FROM prices v JOIN printings pr ON pr.id=v.printing_id WHERE pr.card_id=? AND pr.variant='Holo' ORDER BY v.currency,v.observed DESC,v.id DESC LIMIT 1",
        card.id,
      );
      targets.push({
        card_id: card.id,
        name: card.name,
        number,
        owned,
        study,
        packs,
        chance: 1 - (1 - p) ** packs,
        expected_contribution: price ? { ...price, amount: p * packs * price.amount } : null,
      });
    }
  }
  return targets;
}
