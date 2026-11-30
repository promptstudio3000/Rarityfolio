// Local marketplaces and bazaars per country (Market → Shops). Only sites where collectors really
// sell single trading cards are listed, each in the country it serves: a collector in Germany gets
// Kleinanzeigen and eBay.de, one in Czechia Vinted.cz, Bazoš and Aukro, one in Japan Mercari and
// Yahoo! Auctions. We only link to each site's own search (no scraping); listings are taken over
// only through official APIs (eBay Browse, server/v2/market-hub.mjs).

/** The search word of each game; Japanese sites search in Japanese. */
const GAME_WORD = {
  pokemon: { any: 'pokemon', ja: 'ポケモンカード' },
  mtg: { any: 'magic the gathering', ja: 'マジック ザ ギャザリング' },
  ygo: { any: 'yugioh', ja: '遊戯王' },
  op: { any: 'one piece card', ja: 'ワンピースカード' },
};
/** "card" in the language of the site, added when the user did not type a card name. */
const CARD_WORD = {
  cs: 'karta', sk: 'karta', de: 'karte', fr: 'carte', it: 'carta', es: 'carta', pt: 'carta', pl: 'karta',
  nl: 'kaart', en: 'card', sv: 'kort', da: 'kort', no: 'kort', fi: 'kortti', hu: 'kártya', ro: 'carte',
  hr: 'karta', el: 'κάρτα', lt: 'kortelė', ja: '',
};

/** The search text for a site in language `lang`: the user's term with the game, or the game with "card". */
export function searchText(game, term, lang) {
  const g = GAME_WORD[game] || GAME_WORD.pokemon;
  const word = lang === 'ja' ? g.ja : g.any;
  if (term) return (term + ' ' + word).trim();
  if (game === 'op' || lang === 'ja') return word;
  return (word + ' ' + (CARD_WORD[lang] || 'card')).trim();
}

const enc = encodeURIComponent;
const slug = (s) => enc(s.toLowerCase().replace(/\s+/g, '-'));
const vinted = (tld) => ({ name: 'Vinted', url: (s) => `https://www.vinted.${tld}/catalog?search_text=${enc(s)}` });

/** Per country: language of the search and the sites, most used for cards first. */
export const BAZAARS = {
  CZ: { lang: 'cs', sites: [vinted('cz'), { name: 'Bazoš', url: (s) => `https://www.bazos.cz/search.php?hledat=${enc(s)}` }, { name: 'Aukro', url: (s) => `https://aukro.cz/vysledky-vyhledavani?text=${enc(s)}` }] },
  SK: { lang: 'sk', sites: [vinted('sk'), { name: 'Bazoš', url: (s) => `https://www.bazos.sk/search.php?hledat=${enc(s)}` }] },
  DE: { lang: 'de', sites: [{ name: 'Kleinanzeigen', url: (s) => `https://www.kleinanzeigen.de/s-${slug(s)}/k0` }, vinted('de')] },
  AT: { lang: 'de', sites: [{ name: 'willhaben', url: (s) => `https://www.willhaben.at/iad/kaufen-und-verkaufen/marktplatz?keyword=${enc(s)}` }, vinted('at')] },
  CH: { lang: 'de', sites: [{ name: 'Ricardo', url: (s) => `https://www.ricardo.ch/de/s/${enc(s)}` }] },
  FR: { lang: 'fr', sites: [vinted('fr'), { name: 'Leboncoin', url: (s) => `https://www.leboncoin.fr/recherche?text=${enc(s)}` }] },
  BE: { lang: 'nl', sites: [{ name: '2dehands', url: (s) => `https://www.2dehands.be/q/${enc(s)}/` }, vinted('be')] },
  NL: { lang: 'nl', sites: [{ name: 'Marktplaats', url: (s) => `https://www.marktplaats.nl/q/${enc(s)}/` }, vinted('nl')] },
  LU: { lang: 'fr', sites: [vinted('lu')] },
  IT: { lang: 'it', sites: [vinted('it'), { name: 'Subito', url: (s) => `https://www.subito.it/annunci-italia/vendita/usato/?q=${enc(s)}` }] },
  ES: { lang: 'es', sites: [{ name: 'Wallapop', url: (s) => `https://es.wallapop.com/app/search?keywords=${enc(s)}` }, vinted('es')] },
  PT: { lang: 'pt', sites: [vinted('pt'), { name: 'OLX', url: (s) => `https://www.olx.pt/ads/q-${slug(s)}/` }] },
  PL: { lang: 'pl', sites: [{ name: 'Allegro', url: (s) => `https://allegro.pl/listing?string=${enc(s)}` }, { name: 'OLX', url: (s) => `https://www.olx.pl/oferty/q-${slug(s)}/` }, vinted('pl')] },
  HU: { lang: 'hu', sites: [{ name: 'Vatera', url: (s) => `https://www.vatera.hu/listings/index.php?q=${enc(s)}` }, vinted('hu')] },
  RO: { lang: 'ro', sites: [{ name: 'OLX', url: (s) => `https://www.olx.ro/oferte/q-${slug(s)}/` }, vinted('ro')] },
  HR: { lang: 'hr', sites: [{ name: 'Njuškalo', url: (s) => `https://www.njuskalo.hr/search/?keywords=${enc(s)}` }, vinted('hr')] },
  GR: { lang: 'el', sites: [vinted('gr')] },
  LT: { lang: 'lt', sites: [vinted('lt')] },
  GB: { lang: 'en', sites: [vinted('co.uk')] },
  IE: { lang: 'en', sites: [vinted('ie'), { name: 'DoneDeal', url: (s) => `https://www.donedeal.ie/all?words=${enc(s)}` }] },
  SE: { lang: 'sv', sites: [{ name: 'Tradera', url: (s) => `https://www.tradera.com/search?q=${enc(s)}` }, { name: 'Blocket', url: (s) => `https://www.blocket.se/annonser/hela_sverige?q=${enc(s)}` }, vinted('se')] },
  DK: { lang: 'da', sites: [{ name: 'DBA', url: (s) => `https://www.dba.dk/soeg/?soeg=${enc(s)}` }, vinted('dk')] },
  NO: { lang: 'no', sites: [{ name: 'Finn', url: (s) => `https://www.finn.no/bap/forsale/search.html?q=${enc(s)}` }] },
  FI: { lang: 'fi', sites: [{ name: 'Tori', url: (s) => `https://www.tori.fi/recommerce/forsale/search?q=${enc(s)}` }, vinted('fi')] },
  US: { lang: 'en', sites: [{ name: 'Mercari', url: (s) => `https://www.mercari.com/search/?keyword=${enc(s)}` }] },
  JP: { lang: 'ja', sites: [{ name: 'メルカリ Mercari', url: (s) => `https://jp.mercari.com/search?keyword=${enc(s)}` }, { name: 'Yahoo!オークション', url: (s) => `https://auctions.yahoo.co.jp/search/search?p=${enc(s)}` }] },
};

/**
 * The eBay site of a country, its Browse API marketplace id and whether the CCG singles category
 * (183454) exists there. Other European countries buy on eBay.de, the rest of the world on eBay.com.
 */
const EBAY = {
  US: ['www.ebay.com', 'EBAY_US', true],
  GB: ['www.ebay.co.uk', 'EBAY_GB', true],
  DE: ['www.ebay.de', 'EBAY_DE', true],
  AT: ['www.ebay.at', 'EBAY_AT', false],
  CH: ['www.ebay.ch', 'EBAY_CH', false],
  FR: ['www.ebay.fr', 'EBAY_FR', false],
  IT: ['www.ebay.it', 'EBAY_IT', false],
  ES: ['www.ebay.es', 'EBAY_ES', false],
  NL: ['www.ebay.nl', 'EBAY_NL', false],
  BE: ['www.benl.ebay.be', 'EBAY_BE', false],
  IE: ['www.ebay.ie', 'EBAY_IE', false],
  PL: ['www.ebay.pl', 'EBAY_PL', false],
  CA: ['www.ebay.ca', 'EBAY_CA', true],
  AU: ['www.ebay.com.au', 'EBAY_AU', true],
};
export function ebaySite(country, continent) {
  const [host, marketplace, category] = EBAY[country] || (continent === 'EU' ? EBAY.DE : EBAY.US);
  return { host, marketplace, category, name: 'eBay' + (host === 'www.ebay.com' ? '' : host.replace(/^www\.(benl\.)?ebay/, '')) };
}

/** Cardmarket in the user's language where it has one. */
export const cardmarketLang = (lang) => (['de', 'fr', 'it', 'es'].includes(lang) ? lang : 'en');

/** A first guess of the country from the language when the profile has no place (English: none). */
const LANG_COUNTRY = { cs: 'CZ', de: 'DE', fr: 'FR', it: 'IT', es: 'ES', pl: 'PL', ja: 'JP' };
export const countryFromLang = (lang) => LANG_COUNTRY[String(lang || '').toLowerCase()] || '';

/** The bazaar links of a country for the game and term, or [] when we know none there. */
export function bazaarLinks(country, game, term) {
  const b = BAZAARS[country];
  if (!b) return [];
  const s = searchText(game, term, b.lang);
  return b.sites.map((x) => ({ name: x.name, url: x.url(s) }));
}
