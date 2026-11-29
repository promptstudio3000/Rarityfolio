// AI grading · rough value of a card in a slab, for the result of the grading wizard.
// Rarityfolio has no prices of sold slabs yet (design/GRADING-AI.md kap. 6.6 and 9), only the raw
// price. The wizard therefore shows a ROUGH estimate from typical multiples of the raw price,
// clearly marked as such; the exact value as a 10 is still entered in the calculator.
// Multiples fall as cards get dearer (a cheap modern card in PSA 10 sells for several times its
// raw price, an expensive one for about double), with a floor: a slab never sells for less than
// a few euros however cheap the card is. Pure functions, shared with the node tests.

// Multiples of the raw price at anchor prices in EUR, interpolated on a log scale between them.
const ANCHORS = [
  { eur: 5, m: { 10: 4, 9: 1.6, 8: 1.1, low: 0.8 } },
  { eur: 50, m: { 10: 3, 9: 1.4, 8: 1.0, low: 0.75 } },
  { eur: 300, m: { 10: 2.5, 9: 1.25, 8: 0.9, low: 0.7 } },
  { eur: 1500, m: { 10: 2, 9: 1.15, 8: 0.85, low: 0.65 } },
];
// What a slab of the grade sells for at least, EUR.
export const FLOOR_EUR = { 10: 25, 9: 15, 8: 12, low: 8 };
export const GRADES = ['10', '9', '8', 'low'];

/**
 * Era & rarity factor for graded premiums: Vintage WOTC (<=2003) and Classic EX–BW (2004–2013)
 * command much larger PSA 10 multiples due to low Gem Mint pop; modern chase tiers (SIR/IR/Secret)
 * carry a modest premium over regular modern cards. Neutral (1.0) when metadata is omitted.
 */
export function eraInfo(released, rarity = '') {
  const year = Number(String(released || '').slice(0, 4)) || 0;
  const r = String(rarity || '').toLowerCase();
  const chase = /special illustration|illustration rare|hyper|secret|alt|full art|gold|rainbow|shining|amazing|radiant/.test(r);
  if (year > 0 && year <= 2003) return { era: 'vintage', m10: 1.85, m9: 1.25, labelCs: 'Vintage (WOTC)', labelEn: 'Vintage (WOTC)' };
  if (year > 2003 && year <= 2013) return { era: 'classic', m10: 1.4, m9: 1.15, labelCs: 'Klasická éra', labelEn: 'Classic era' };
  if (chase) return { era: 'chase', m10: 1.12, m9: 1.04, labelCs: 'Chase / Alt Art', labelEn: 'Chase / Alt Art' };
  return { era: 'modern', m10: 1, m9: 1, labelCs: 'Moderní', labelEn: 'Modern' };
}

/** Multiple of the raw price for a grade at a raw price in EUR. */
export function multiple(rawEur, grade) {
  const a = ANCHORS;
  if (!(rawEur > a[0].eur)) return a[0].m[grade];
  if (rawEur >= a[a.length - 1].eur) return a[a.length - 1].m[grade];
  const i = a.findIndex((x) => x.eur > rawEur);
  const lo = a[i - 1],
    hi = a[i];
  const k = (Math.log(rawEur) - Math.log(lo.eur)) / (Math.log(hi.eur) - Math.log(lo.eur));
  return lo.m[grade] + (hi.m[grade] - lo.m[grade]) * k;
}

/**
 * Rough slab values from the raw price. eur = units of the price's currency per 1 EUR (25 for
 * CZK, 1 for EUR). Optional released/rarity calibrate the PSA 10 / 9 multiplier to era & tier.
 * Returns { 10, 9, 8, low } in the price's currency, rounded sensibly.
 */
export function gradedValues(raw, { eur = 1, released = null, rarity = '' } = {}) {
  if (!(raw > 0) || !(eur > 0)) return null;
  const rawEur = raw / eur;
  const ef = released || rarity ? eraInfo(released, rarity) : { m10: 1, m9: 1 };
  const out = {};
  for (const g of GRADES) {
    const mult = multiple(rawEur, g) * (g === '10' ? ef.m10 : g === '9' ? ef.m9 : 1);
    out[g] = round(Math.max(raw * mult, FLOOR_EUR[g] * eur));
  }
  return out;
}

/** Direct search links for real sold slab comps (eBay Sold & 130point) — zero brittle scraping. */
export function soldSearchLinks(card, grade = 10) {
  const parts = [card?.name, card?.number, card?.code || card?.set_name, 'PSA', String(grade)].filter(Boolean).join(' ');
  const q = encodeURIComponent(parts);
  return {
    ebay: 'https://www.ebay.com/sch/i.html?_nkw=' + q + '&LH_Sold=1&LH_Complete=1&_sop=13',
    point130: 'https://130point.com/sales/',
    query: parts,
  };
}
/** 2 significant-ish digits: 1 234 → 1 200, 57.3 → 57, 8.47 → 8.5. */
export function round(v) {
  if (!(v > 0)) return 0;
  const step = v >= 1000 ? 100 : v >= 100 ? 10 : v >= 10 ? 1 : 0.1;
  return Math.round(v / step) * step;
}

/**
 * Expected value of the slab with the odds of each grade { p10, p9, p8, pLow } and the value if
 * it is not a 10 (the "v9" of gradingCalc in v2-grading-math.js).
 */
export function slabOutlook(values, odds) {
  if (!values) return null;
  const p = { 10: odds.p10 || 0, 9: odds.p9 || 0, 8: odds.p8 || 0, low: odds.pLow || 0 };
  const sum = p[10] + p[9] + p[8] + p.low || 1;
  const expected = GRADES.reduce((a, g) => a + (p[g] / sum) * values[g], 0);
  const rest = sum - p[10];
  const ifNot10 = rest > 0 ? ['9', '8', 'low'].reduce((a, g) => a + (p[g] / rest) * values[g], 0) : values[9];
  return { expected: round(expected), ifNot10: round(ifNot10) };
}

/** Name of a PSA grade for the slab label ("GEM MT", "MINT"…). */
export const PSA_WORDS = { 10: 'GEM MT', 9: 'MINT', 8: 'NM-MT', 7: 'NM', 6: 'EX-MT', 5: 'EX', 4: 'VG-EX', 3: 'VG', 2: 'GOOD', 1: 'PR' };
export const psaWord = (grade) => PSA_WORDS[Math.floor(Number(grade))] || '';
