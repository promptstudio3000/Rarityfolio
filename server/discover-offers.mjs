// Discover exact copy URLs through the shop's public sitemap and card page. No search endpoints or account cookies.
import { listingUrl, fetchOffer, matchOffer } from './cardpeak.mjs';
const STORE = 'https://cardpeak.cz';
const groupPath = /^\/kusove-karty\/[a-z\d-]+\/[a-z\d-]+$/;
const slug = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
const ordinal = (s) =>
  String(s)
    .replace(/^(\D*)0+(?=\d)/i, '$1')
    .toLowerCase();
export function groupLinks(sitemap, card, set) {
  const groups = new Set([slug(set.name), slug(set.series + ' ' + set.name)]),
    name = slug(card.name);
  const matches = new Set();
  for (const m of sitemap.matchAll(
    /<loc>(https:\/\/cardpeak\.cz\/kusove-karty\/([^/<]+)\/([^/<]+))<\/loc>/g,
  )) {
    const [, url, group, item] = m;
    if (!groups.has(group) || !groupPath.test(new URL(url).pathname)) continue;
    const prefix = name + '-' + group + '-';
    if (!item.startsWith(prefix)) continue;
    const num = item.slice(prefix.length).split('-')[0];
    if (ordinal(num) === ordinal(card.number.split('/')[0])) matches.add(url);
  }
  return [...matches];
}
export function copyLinks(html, groupUrl) {
  const group = new URL(groupUrl);
  if (group.origin !== STORE || !groupPath.test(group.pathname))
    throw new Error('Unexpected Cardpeak card page');
  const found = new Set();
  for (const m of html.matchAll(/href="(\/kusove-karty\/[a-z\d-]+\/[a-z\d-]+\/[a-z\d-]+)"/g)) {
    const url = listingUrl(STORE + m[1]);
    if (url && url.startsWith(group.href + '/')) found.add(url);
  }
  return [...found];
}

export function createOfferFinder(fetchImpl = fetch) {
  let sitemap,
    expires = 0,
    sitemapRequest;
  const text = async (url) => {
    const r = await fetchImpl(url, {
      redirect: 'error',
      headers: { 'User-Agent': 'Rarityfolio/1.0 (Pokémon card prices)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) throw Error('Cardpeak HTTP ' + r.status);
    return r.text();
  };
  async function index() {
    if (sitemap && Date.now() < expires) return sitemap;
    if (!sitemapRequest)
      sitemapRequest = text(STORE + '/sitemap.xml')
        .then((value) => {
          if (!value.includes('<urlset') || !value.includes(STORE + '/kusove-karty/'))
            throw Error('Unusable shop sitemap');
          sitemap = value;
          expires = Date.now() + 86400000;
          return value;
        })
        .finally(() => {
          sitemapRequest = null;
        });
    return sitemapRequest;
  }
  return async function (card, set, printings, { maxCopies = 12 } = {}) {
    if (!(Number.isInteger(maxCopies) && maxCopies >= 1 && maxCopies <= 30))
      throw Error('Invalid copy limit');
    const urls = groupLinks(await index(), card, set);
    if (urls.length !== 1)
      return {
        observations: [],
        checked: 0,
        more: false,
        reason: urls.length ? 'ambiguous_product' : 'no_product',
      };
    const links = copyLinks(await text(urls[0]), urls[0]);
    const observations = [],
      failures = [];
    for (const url of links.slice(0, maxCopies)) {
      try {
        const offer = await fetchOffer(url, fetchImpl);
        if (offer.gone) {
          observations.push(offer);
          continue;
        }
        const id = matchOffer(offer, { sets: [set], cards: [card], printings });
        if (id) observations.push({ ...offer, printing_id: id });
      } catch (error) {
        failures.push({ source: url, reason: error.message });
      }
    }
    return {
      observations,
      checked: Math.min(maxCopies, links.length),
      more: links.length > maxCopies,
      failures,
    };
  };
}
