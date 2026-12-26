// "V muzeu": which museums of the art catalogue stand around the visitor. Worked out here, on the
// device, from the list of places the server gives to everybody alike (GET v2/art/places), so the
// position is never sent anywhere, and neither is the list of museums found near it (that list
// would give the position away just as well). No imports: the tests run this file as it is.

/** Metres between two places on the globe. */
export function metresBetween(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

// A museum this close is where the visitor stands: a large one is a few hundred metres across, its
// place in the catalogue is one point and a phone indoors is not exact.
export const HERE = 600;
// The others worth the trip the same day.
export const AROUND = 30000;

/**
 * The museums around a place. `places` are [q, lat, lon, works, …] rows.
 *  - here: the nearest ones within HERE metres, the nearest first (at most `hereMax`);
 *  - near: of the others within AROUND metres those with the most works (at most `nearMax`),
 *    again the nearest first.
 * Both as [q, metres].
 */
export function museumsAround(places, lat, lon, { hereMax = 6, nearMax = 8 } = {}) {
  const close = [];
  for (const [q, la, lo, works] of places) {
    // A degree of latitude is about 111 km: what is clearly too far needs no trigonometry.
    if (Math.abs(la - lat) > AROUND / 111000) continue;
    const d = metresBetween(lat, lon, la, lo);
    if (d <= AROUND) close.push([q, d, works]);
  }
  close.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  const here = close.filter(([, d]) => d <= HERE).slice(0, hereMax);
  const taken = new Set(here.map(([q]) => q));
  const near = close
    .filter(([q]) => !taken.has(q))
    .sort((a, b) => b[2] - a[2] || a[1] - b[1])
    .slice(0, nearMax)
    .sort((a, b) => a[1] - b[1]);
  const row = ([q, d]) => [q, Math.round(d)];
  return { here: here.map(row), near: near.map(row) };
}

/** A distance as a sign would give it: 140 m, 1.2 km, 14 km. `num` formats a number for the language. */
export function distanceText(metres, num = String) {
  if (metres < 950) return num(Math.max(10, Math.round(metres / 10) * 10)) + ' m';
  const km = metres / 1000;
  return num(km < 10 ? Math.round(km * 10) / 10 : Math.round(km)) + ' km';
}
