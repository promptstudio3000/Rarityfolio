// P8 · balance of a many-for-many trade, shared by the browser (composer) and the server
// (warnings). Pure functions, no DOM.
//
// Values are reference prices in CZK per piece. cash > 0 means the proposer (side a) pays the
// partner, cash < 0 means the partner pays. "mine" is the side of the person looking.
export const UNBALANCED = 0.4; // getting less than 40 % of what you give is flagged

export function sideValue(items) {
  let value = 0,
    unpriced = 0;
  for (const i of items) {
    const n = Number(i.qty) || 0;
    if (i.value == null || !Number.isFinite(Number(i.value))) unpriced += n;
    else value += n * Number(i.value);
  }
  return { value: Math.round(value), unpriced };
}

/** Balance from one side's point of view: what I give (cards + cash) and what I get. */
export function balance({ give, get, cash = 0, mine = 'a' }) {
  const g = sideValue(give),
    r = sideValue(get);
  const cashOut = mine === 'a' ? Math.max(0, cash) : Math.max(0, -cash);
  const cashIn = mine === 'a' ? Math.max(0, -cash) : Math.max(0, cash);
  const out = g.value + cashOut,
    inn = r.value + cashIn;
  return {
    give: g.value,
    get: r.value,
    cashOut,
    cashIn,
    out,
    in: inn,
    diff: inn - out, // > 0: I come out ahead
    // Cash top-up (from side a's point of view) that makes the card values equal.
    even: mine === 'a' ? r.value - g.value : g.value - r.value,
    ratio: out > 0 ? inn / out : null,
    unbalanced: out > 0 && inn < UNBALANCED * out,
    unpriced: g.unpriced + r.unpriced,
  };
}
