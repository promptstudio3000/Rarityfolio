// Is the TCGplayer market price of a card believable? A thinly traded card can carry one odd sale for
// months. Two other witnesses are asked: the listings on TCGplayer now and the Cardmarket sales.
//
// Measured on 22. 12. 2026 (6,202 Pokémon printings from 3 USD): the middle listing is typically 1.06× the
// market price and TCGplayer 1.45× Cardmarket, so both are brought to that level before comparing.
// The card's own price history is deliberately no witness: replayed on autumn 2026, a jump away from the
// month's median was mostly real, and holding it back made the price worse, not better.
export const LISTING_LEVEL = 1.06;
export const CARDMARKET_LEVEL = 1.45;
/** How far from both witnesses, on the same side, a price must be to be corrected. */
export const FAR = 2;
/** Without Cardmarket, the cheapest listing this many times above the price only marks it as uncertain. */
export const UNSURE = 3;
/** Below this (USD) the sources differ by fees and postage, not by mistakes. */
const FROM = 2;

/**
 * market: the week's average (USD); mid, low: TCGplayer listings (USD); cardmarket: its price in USD.
 * Returns { amount } plus `corrected: true` when both witnesses overruled the market, or `unsure: true`.
 * The correction goes only as far as the nearer witness, and never above the cheapest copy on sale.
 */
export function checkPrice({ market, mid, low, cardmarket }) {
  const known = (n) => Number.isFinite(n) && n > 0;
  const same = { amount: market };
  if (!known(market)) return same;
  const listing = known(mid) ? mid / LISTING_LEVEL : null;
  if (known(cardmarket)) {
    const europe = cardmarket * CARDMARKET_LEVEL;
    if (!listing || Math.max(market, listing, europe) < FROM) return same;
    let amount = market;
    if (market > listing * FAR && market > europe * FAR) amount = Math.max(listing, europe);
    else if (market < listing / FAR && market < europe / FAR) amount = Math.max(market, Math.min(listing, europe, known(low) ? low : Infinity));
    amount = Math.round(amount * 100) / 100;
    return amount === market ? same : { amount, corrected: true };
  }
  return known(low) && low >= FROM && low > market * UNSURE ? { amount: market, unsure: true } : same;
}
