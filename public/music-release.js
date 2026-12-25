// MusicBrainz releases for the music collection, shared by the server (server/music.mjs) and the
// browser, which asks MusicBrainz itself when the server's address is turned away.
const API = 'https://musicbrainz.org/ws/2';

const text = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** MusicBrainz medium formats → the Formát options of the music preset. */
export function formatOf(media = []) {
  const f = String(media[0]?.format || '');
  if (/7"/.test(f)) return 'EP / SP 7"';
  if (/10"/.test(f)) return '10"';
  if (/vinyl|12"/i.test(f)) return 'LP 12"';
  if (/CD/.test(f)) return 'CD';
  if (/cassette/i.test(f)) return 'kazeta';
  return null;
}

/** The parts of a MusicBrainz release a collection uses. */
export function tidyRelease(r) {
  const artist = (Array.isArray(r['artist-credit']) ? r['artist-credit'] : []).map((a) => (a?.name || '') + (a?.joinphrase || '')).join('').trim();
  const li = (Array.isArray(r['label-info']) ? r['label-info'] : []).find((x) => x?.label?.name) || {};
  const year = /^\d{4}/.test(r.date || '') ? Number(r.date.slice(0, 4)) : null;
  // XE = Europe, XW = worldwide: not a country, but still the pressing.
  const country = /^[A-Z]{2}$/.test(r.country || '') ? r.country : null;
  const media = Array.isArray(r.media) ? r.media : [];
  const id = /^[0-9a-f-]{36}$/.test(r.id || '') ? r.id : null;
  return {
    title: text(r.title),
    artist: text(artist, 200),
    label: text(li.label?.name, 120),
    catno: text(li['catalog-number'], 60),
    year,
    country,
    format: formatOf(media),
    // The medium as MusicBrainz names it ("12\" Vinyl", "Cassette"), for the line under a search hit.
    medium: text(media[0]?.format, 40),
    discs: media.length > 1 ? media.length : null,
    pressing: [country === 'XE' ? 'Evropa' : country === 'XW' ? 'svět' : country, year].filter(Boolean).join(' ') || null,
    cover: id ? `https://coverartarchive.org/release/${id}/front-250` : null,
    url: id ? 'https://musicbrainz.org/release/' + id : null,
  };
}

/** Releases keep the code as printed: a UPC-A may be stored with or without the leading 0 of its EAN-13. */
export const barcodeVariants = (n) => [...new Set([n.code, n.code.replace(/^0(\d{12})$/, '$1'), n.kind === 'upca' ? '0' + n.code : n.code])];
export const searchUrl = (variants) => `${API}/release/?query=${encodeURIComponent(variants.map((v) => 'barcode:' + v).join(' OR '))}&fmt=json&limit=5`;
/** Only releases whose barcode really is the code (the search also returns near matches). */
export const matching = (body, variants) => (Array.isArray(body?.releases) ? body.releases : []).filter((r) => variants.includes(String(r.barcode || '')));

/**
 * What a collector types to find a record ("pink floyd dark side", "SHVL 804") as a MusicBrainz
 * query: every word has to be in the release's name, its artist or its catalogue number.
 */
export function recordQuery(raw) {
  const words = String(raw || '')
    .normalize('NFC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  return words.map((w) => `(release:${w} OR artist:${w} OR catno:${w})`).join(' AND ');
}
export const recordSearchUrl = (raw, limit = 10) => `${API}/release/?fmt=json&limit=${limit}&query=${encodeURIComponent(recordQuery(raw))}`;

/**
 * A release (tidyRelease) in the shape every search by name answers with (server/find.mjs): one
 * pressing, with its format, label and catalogue number. Shared with the browser, which asks
 * MusicBrainz itself when it turns the server's address away.
 */
export function foundRecord(r) {
  const title = [r.artist, r.title].filter(Boolean).join(' – ');
  const facts = [r.medium, r.label, r.catno, r.country ? { country: r.country } : null, r.year].filter((x) => x != null && x !== '');
  return {
    kind: 'record',
    ref: r.url || 'mb:' + title,
    title,
    sub: facts,
    image: r.cover,
    source: r.source === 'discogs' ? 'Discogs' : 'MusicBrainz',
    url: r.url,
    set: { title },
    fill: { year_from: r.year, f_artist: r.artist, f_album: r.title, f_format: r.discs && r.discs > 2 ? 'box set' : r.format, f_label: r.label, f_catno: r.catno, f_pressing: r.pressing },
  };
}
