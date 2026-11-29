export function marketObservations(card, source) {
  const id = card.id,
    observations = [];
  for (const print of card.variants_detailed || []) {
    if (
      print.stamp?.length ||
      print.subtype ||
      print.foil ||
      (print.size && print.size !== 'standard') ||
      (print.languages && !print.languages.includes('en'))
    )
      continue;
    const variant = { normal: 'Normal', reverse: 'Reverse', holo: 'Holo' }[print.type];
    if (!variant) continue;
    const cm = print.pricing?.cardmarket,
      tcg = print.pricing?.tcgplayer;
    const sku =
      tcg?.[{ normal: 'normal', reverse: 'reverse-holofoil', holo: 'holofoil' }[print.type]];
    const cmReverse = print.type === 'reverse';
    for (const [amount, currency, observed, seller, market] of [
      [
        cmReverse ? cm?.['trend-holo'] : cm?.trend,
        cm?.unit,
        cm?.updated,
        cm?.idProduct
          ? 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=' + cm.idProduct
          : '',
        'Cardmarket trend',
      ],
      [
        sku?.marketPrice,
        tcg?.unit,
        tcg?.updated,
        sku?.productId ? 'https://www.tcgplayer.com/product/' + sku.productId : '',
        'TCGplayer market',
      ],
    ]) {
      if (!(
        Number.isFinite(amount) &&
        amount > 0 &&
        /^[A-Z]{3}$/.test(currency) &&
        Number.isFinite(Date.parse(observed))
      ))
        continue;
      const p = { card_id: id, variant, currency, amount, observed, source, seller, market };
      observations.push(p);
    }
  }
  return observations;
}
export async function fetchMarket(id) {
  if (!/^[a-zA-Z0-9][\w.-]{0,100}$/.test(id) || id.includes('..')) throw Error('Invalid TCGdex ID');
  const source = 'https://api.tcgdex.net/v2/en/cards/' + encodeURIComponent(id);
  const res = await fetch(source, {
    redirect: 'error',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw Error('HTTP ' + res.status);
  const card = await res.json();
  if (card.id !== id) throw Error('Unexpected identity');
  return marketObservations(card, source);
}
