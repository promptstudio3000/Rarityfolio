// P6 · arithmetic of the "is grading worth it?" calculator. Pure functions without DOM, so the
// same code runs in the browser and in node tests.
//
// Model: you give up selling the card raw (raw) and pay grading (fee + your share of shipping).
// With probability p10 the slab is a 10 and sells for v10; otherwise it sells for v9
// (by default the same as raw, i.e. a lower grade adds nothing).
export function gradingCalc({ raw, fee, shipping = 0, cards = 1, p10 = 0.3, v10 = null, v9 = null }) {
  const n = Math.max(1, Math.floor(Number(cards)) || 1);
  const cost = Number(fee) + (Number(shipping) || 0) / n;
  const base = Number(raw) + cost;
  const nine = v9 == null || v9 === '' ? Number(raw) : Number(v9);
  const p = Math.min(1, Math.max(0, Number(p10) || 0));
  const ten = v10 == null || v10 === '' ? null : Number(v10);
  const needV10 = p > 0 ? (base - (1 - p) * nine) / p : null;
  const needP10 = nine >= base ? 0 : ten != null && ten > nine ? Math.min(1, (base - nine) / (ten - nine)) : null;
  const expected = ten != null ? p * ten + (1 - p) * nine : null;
  const profit = expected != null ? expected - base : null;
  const verdict = profit == null ? null : profit > 0.1 * cost ? 'yes' : profit >= -0.1 * cost ? 'close' : 'no';
  return { cost, base, needV10, needP10, expected, profit, verdict };
}

/** Problems with a service choice: declared value over the tier limit, too few cards. */
export function serviceWarnings(service, { v10, raw, cards }) {
  const out = [];
  const declared = Math.max(Number(v10) || 0, Number(raw) || 0);
  if (service.max != null && declared > service.max) out.push('over_max');
  if (service.min_cards && (Number(cards) || 1) < service.min_cards) out.push('min_cards');
  if (!service.shipping) out.push('shipping_unknown');
  return out;
}
