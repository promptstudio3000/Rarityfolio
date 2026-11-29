// Exact individual product pages from the Czech retailer. Input consists only of public structured data.
import { printedCounts } from './set-printed-counts.mjs';
const ORIGIN = 'https://cardpeak.cz';
const PATH = /^\/kusove-karty\/[a-z\d-]+\/[a-z\d-]+\/[a-z\d-]+$/;
export function listingUrl(input) {
  try {
    const url = new URL(input);
    return url.origin === ORIGIN &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      PATH.test(url.pathname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function fieldMap(product) {
  const fields = new Map();
  for (const property of product.additionalProperty || []) {
    if (property['@type'] === 'PropertyValue' && typeof property.value === 'string') {
      fields.set(property.name, property.value.trim().replace(/\s+/g, ' '));
    }
  }
  return fields;
}
const fold = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
const cardNumber = (value) =>
  String(value)
    .toLowerCase()
    .replace(/^(\D*)0+(?=\d)/, '$1');

export function individualOffer(html, requestedUrl, observed) {
  if (!listingUrl(requestedUrl) || !Number.isFinite(Date.parse(observed))) return null;
  const products = [];
  for (const tag of html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    const doc = JSON.parse(tag[1]);
    for (const entity of Array.isArray(doc) ? doc : doc['@graph'] || [doc]) {
      if (entity['@type'] === 'Product') products.push(entity);
    }
  }
  if (products.length !== 1) return null;
  const p = products[0],
    o = p.offers,
    f = fieldMap(p);
  if (
    !o ||
    o['@type'] !== 'Offer' ||
    listingUrl(o.url) !== requestedUrl ||
    o.seller?.name !== 'Cardpeak' ||
    !p.sku
  )
    return null;
  if (
    p.brand?.name !== 'Pokémon TCG' ||
    f.get('Jazyk') !== 'English' ||
    !f.get('Stav') ||
    !f.get('Varianta')
  )
    return null;
  const set = f.get('Set code'),
    number = f.get('Číslo karty'),
    setName = f.get('Set');
  if (!set || !number || !setName || !/^[\w.-]+\/[\w.-]+$/.test(number)) return null;
  const suffix = ' (' + set + ' ' + number + ') — ' + setName;
  if (!p.name?.endsWith(suffix)) return null;
  const name = p.name.slice(0, -suffix.length);
  const stock = o.availability;
  if (
    stock !== 'https://schema.org/InStock' &&
    stock !== 'https://schema.org/OutOfStock' &&
    stock !== 'https://schema.org/SoldOut'
  )
    return null;
  if (o.priceCurrency !== 'CZK' || !/^\d+(?:\.\d{1,2})?$/.test(String(o.price))) return null;
  const amount = Number(o.price);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return {
    seller: 'Cardpeak',
    sku: p.sku,
    source: requestedUrl,
    observed: new Date(observed).toISOString(),
    name,
    set_code: set,
    set_name: setName,
    number,
    language: 'en',
    provider_variant: f.get('Varianta'),
    condition: f.get('Stav'),
    currency: o.priceCurrency,
    amount,
    available: stock === 'https://schema.org/InStock',
  };
}

export function matchOffer(offer, catalog) {
  // Set name, printed code, card name, number and language protect against same-number cards and translated sets.
  const groups = catalog.sets.filter(
    (s) =>
      fold(s.code) === fold(offer.set_code) &&
      [s.name, s.series + ' ' + s.name].some((name) => fold(name) === fold(offer.set_name)),
  );
  if (groups.length !== 1) return null;
  const [number, denominator] = offer.number.split('/');
  if (!denominator) return null;
  const candidates = catalog.cards.filter(
    (c) =>
      c.set_id === groups[0].id &&
      cardNumber(c.number.split('/')[0]) === cardNumber(number) &&
      fold(c.name) === fold(offer.name) &&
      cardNumber(
        c.number.split('/')[1] || groups[0].official_count || printedCounts[groups[0].id] || '',
      ) === cardNumber(denominator),
  );
  if (candidates.length !== 1) return null;
  const wanted = new Map([
    ['normal', 'Normal'],
    ['nonholo', 'Normal'],
    ['normalholo', 'Holo'],
    ['reverseholo', 'Reverse'],
    ['cosmosholo', 'Cosmos'],
    ['cosmosreverseholo', 'Cosmos Reverse'],
    ['pokéballreverseholo', 'Poké Ball'],
    ['masterballreverseholo', 'Master Ball'],
    ['energyreverseholo', 'Energy Ball'],
    ['tinselholo', 'Holo'],
    ['gamestop', 'GameStop stamped'],
    ['ebgames', 'EB Games stamped'],
    ['7eleven', '7-Eleven stamped'],
  ]).get(fold(offer.provider_variant));
  if (!wanted || (wanted === 'Energy Ball' && groups[0].code !== 'ASC')) return null;
  const expectedEdition = fold(offer.provider_variant) === 'tinselholo' ? 'tinsel' : '';
  const eligible = catalog.printings.filter(
    (p) =>
      p.card_id === candidates[0].id &&
      p.lang === offer.language &&
      p.variant === wanted &&
      (['GameStop stamped', 'EB Games stamped', '7-Eleven stamped'].includes(wanted)
        ? /^$|^(normal|holo|reverse)$/.test(p.edition)
        : (p.edition || '') === expectedEdition),
  );
  return eligible.length === 1 ? eligible[0].id : null;
}

export async function fetchOffer(url, fetchImpl = fetch) {
  if (!listingUrl(url)) throw new Error('Expected a direct HTTPS Cardpeak copy listing');
  const response = await fetchImpl(url, {
    redirect: 'error',
    headers: { Accept: 'text/html', 'User-Agent': 'Rarityfolio/1.0 (Pokémon card prices)' },
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 404 || response.status === 410)
    return { gone: true, source: url, observed: new Date().toISOString() };
  if (!response.ok) throw new Error('Cardpeak HTTP ' + response.status);
  const offer = individualOffer(await response.text(), url, new Date().toISOString());
  if (!offer) throw new Error('Unsupported or changed listing identity');
  return offer;
}
