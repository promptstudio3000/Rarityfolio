export const dailySource = 'https://api.cnb.cz/cnbapi/exrates/daily?lang=EN';
const currencies = ['CZK', 'EUR', 'USD'];
const dayMs = 86400000;
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Prague',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const datedSource = (date) => 'https://api.cnb.cz/cnbapi/exrates/daily?date=' + date + '&lang=EN';
const positive = (value) => Number.isFinite(value) && value > 0;
/** CZK, EUR and USD always; any other currency when the fixing at hand lists it. */
const known = (code, snapshot) =>
  currencies.includes(code) || (typeof code === 'string' && /^[A-Z]{3}$/.test(code) && positive(snapshot?.rates?.[code]?.rate) && positive(snapshot.rates[code].amount));

function dayNumber(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return NaN;
  return time / dayMs;
}
function fresh(snapshot, now) {
  if (!snapshot || !Number.isFinite(+now)) return false;
  const age = dayNumber(today.format(now)) - dayNumber(snapshot.date);
  return (
    age >= 0 &&
    age <= 7 &&
    snapshot.source === datedSource(snapshot.date) &&
    snapshot.base === 'CZK' &&
    ['EUR', 'USD'].every(
      (code) => positive(snapshot.rates?.[code]?.amount) && positive(snapshot.rates[code].rate),
    )
  );
}

export function snapshotFromCnb(payload) {
  if (!Array.isArray(payload?.rates)) return null;
  const eur = payload.rates.filter((x) => x.currencyCode === 'EUR'),
    usd = payload.rates.filter((x) => x.currencyCode === 'USD');
  if (eur.length !== 1 || usd.length !== 1) return null;
  const rows = [eur[0], usd[0]],
    date = rows[0].validFor,
    order = rows[0].order;
  if (
    !Number.isFinite(dayNumber(date)) ||
    !Number.isInteger(order) ||
    order < 1 ||
    !rows.every(
      (r) => r.validFor === date && r.order === order && positive(r.amount) && positive(r.rate),
    )
  )
    return null;
  // EUR and USD are what prices come in and must be there; every other currency of the same
  // fixing is kept too, so amounts can be shown in the visitor's own currency.
  const rates = Object.fromEntries(
    payload.rates
      .filter((r) => /^[A-Z]{3}$/.test(r.currencyCode || '') && r.validFor === date && positive(r.amount) && positive(r.rate))
      .map((r) => [r.currencyCode, { amount: r.amount, rate: r.rate }]),
  );
  return { base: 'CZK', date, order, source: datedSource(date), rates };
}

// rate means CZK paid per published amount of the source currency. Keep full precision for comparisons.
export function convertFx(amount, from, to, snapshot, now = new Date()) {
  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    !known(from, snapshot) ||
    !known(to, snapshot)
  )
    return null;
  if (from === to)
    return {
      amount,
      currency: to,
      original_amount: amount,
      original_currency: from,
      rate: 1,
      date: null,
      source: null,
    };
  if (!fresh(snapshot, now)) return null;
  const perUnit = (code) =>
    code === 'CZK' ? 1 : snapshot.rates[code].rate / snapshot.rates[code].amount;
  const rate = perUnit(from) / perUnit(to),
    result = amount * rate;
  if (!positive(rate) || !Number.isFinite(result)) return null;
  return {
    amount: result,
    currency: to,
    original_amount: amount,
    original_currency: from,
    rate,
    date: snapshot.date,
    source: snapshot.source,
  };
}

// On outage preserve only a still-valid previously verified fixing. Call centrally once per day.
export async function refreshFx(previous = null, { now = new Date(), fetchImpl = fetch } = {}) {
  try {
    const response = await fetchImpl(dailySource, {
      redirect: 'error',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error('Unavailable daily fixing');
    const next = snapshotFromCnb(await response.json());
    if (fresh(next, now) && (!fresh(previous, now) || next.date >= previous.date)) return next;
  } catch {
    /* An unavailable fixing simply excludes cross-currency comparisons. */
  }
  return fresh(previous, now) ? previous : null;
}
