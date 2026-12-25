// A species found by name brings where it belongs (server/nature.mjs, server/find.mjs): its family
// and the Wikipedia article in the viewer's language from the species' own iNaturalist page, and
// for an animal its group in the collection's own words. iNaturalist is never asked here: the
// answers are shaped like the ones it gave for taxa 56133 and 48978 on 2026-12-25.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-nature-find-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { searchNatureTaxa, inatFamily, tidyInatTaxon } = await import('../server/nature.mjs');
const { findItems, saveFound, foundTaxon } = await import('../server/find.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, plants, animals;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  plants = call('POST collections', ann, { name: 'Rostliny', preset: 'plants', lang: 'cs' }).id;
  animals = call('POST collections', ann, { name: 'Zvířata', preset: 'animals', lang: 'cs' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const OAK = { id: 56133, name: 'Quercus robur', rank: 'species', preferred_common_name: 'dub letní', iconic_taxon_name: 'Plantae', wikipedia_url: 'http://en.wikipedia.org/wiki/Quercus_robur' };
const OAK_PAGE = {
  ...OAK,
  wikipedia_url: 'https://cs.wikipedia.org/wiki/Dub_letní',
  ancestors: [
    { rank: 'kingdom', name: 'Plantae', preferred_common_name: 'rostliny' },
    { rank: 'order', name: 'Fagales', preferred_common_name: 'bukotvaré' },
    { rank: 'family', name: 'Fagaceae', preferred_common_name: 'bukovité' },
  ],
};
const TIT = { id: 203153, name: 'Parus major', rank: 'species', preferred_common_name: 'sýkora koňadra', iconic_taxon_name: 'Aves' };
const TIT_PAGE = { ...TIT, wikipedia_url: null, ancestors: [{ rank: 'family', name: 'Paridae', preferred_common_name: null }] };
/** iNaturalist: the search answers with `found`, the species' pages with `pages` (null: no answer). */
function inat(found, pages) {
  const asked = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    asked.push(u.pathname + u.search);
    if (/\/taxa\/[\d,]+$/.test(u.pathname)) return pages ? new Response(JSON.stringify({ results: pages }), { status: 200 }) : new Response('busy', { status: 503 });
    return new Response(JSON.stringify({ results: found }), { status: 200 });
  };
  return { asked, fetchImpl };
}

test('the family is read from the ancestors, with its name in the viewer\'s language when there is one', () => {
  assert.equal(inatFamily(OAK_PAGE), 'bukovité (Fagaceae)');
  assert.equal(inatFamily(TIT_PAGE), 'Paridae');
  assert.equal(inatFamily({ ancestors: [{ rank: 'family', name: 'Rosaceae', preferred_common_name: 'Rosaceae' }] }), 'Rosaceae');
  assert.equal(inatFamily(OAK), null, 'the search itself does not say');
  assert.equal(tidyInatTaxon(OAK).family, null);
});

test('a search asks once more for the pages of what it found: family and the article in the viewer\'s language', async () => {
  const web = inat([OAK], [OAK_PAGE]);
  const r = await searchNatureTaxa('dub letní', { kind: 'plants', lang: 'cs', fetchImpl: web.fetchImpl });
  assert.deepEqual([r.taxa[0].common, r.taxa[0].family, r.taxa[0].url], ['dub letní', 'bukovité (Fagaceae)', 'https://cs.wikipedia.org/wiki/Dub_letní']);
  assert.equal(web.asked.length, 2);
  assert.match(web.asked[1], /^\/v1\/taxa\/56133\?locale=cs$/);
  // Kept with the family, so the same words cost nothing next time.
  const again = inat([], null);
  assert.equal((await searchNatureTaxa('dub letní', { kind: 'plants', lang: 'cs', fetchImpl: again.fetchImpl })).taxa[0].family, 'bukovité (Fagaceae)');
  assert.equal(again.asked.length, 0);
  // The pages not answering does not lose what the search found.
  const half = await searchNatureTaxa('quercus', { kind: 'plants', lang: 'cs', fetchImpl: inat([OAK], null).fetchImpl });
  assert.deepEqual([half.taxa.length, half.taxa[0].family, half.taxa[0].url], [1, null, 'http://en.wikipedia.org/wiki/Quercus_robur']);
});

test('a found plant fills its family and link; a found bird its group in the collection\'s words', async () => {
  const oak = (await findItems(ann, { sp: plants, q: 'dub', ask: true, lang: 'cs' }, { fetchImpl: inat([OAK], [OAK_PAGE]).fetchImpl })).items[0];
  assert.deepEqual(oak.sub, ['Quercus robur', 'bukovité (Fagaceae)']);
  assert.deepEqual(oak.fill, { f_family: 'bukovité (Fagaceae)', f_link: 'https://cs.wikipedia.org/wiki/Dub_letní' });
  const it = call('GET item', ann, {}, { id: saveFound(ann, { space: plants, item: oak }).id });
  // The link is stored the way an address is written, with the letters encoded.
  assert.deepEqual([it.title, it.fields.latin, it.fields.family, decodeURI(it.fields.link)], ['dub letní', 'Quercus robur', 'bukovité (Fagaceae)', 'https://cs.wikipedia.org/wiki/Dub_letní']);

  // The catalogue says "Birds"; a Czech collection offers "ptáci", and that is what the form gets.
  assert.equal(foundTaxon(tidyInatTaxon(TIT)).fill.f_group, 'Birds');
  const tit = (await findItems(ann, { sp: animals, q: 'sýkora', ask: true, lang: 'cs' }, { fetchImpl: inat([TIT], [TIT_PAGE]).fetchImpl })).items[0];
  assert.equal(tit.fill.f_group, 'ptáci');
  const bird = call('GET item', ann, {}, { id: saveFound(ann, { space: animals, item: tit }).id });
  assert.deepEqual([bird.title, bird.fields.latin, bird.fields.group], ['sýkora koňadra', 'Parus major', 'ptáci']);
  // A snail is an animal of no listed group: "jiní".
  const snail = (await findItems(ann, { sp: animals, q: 'dirona', ask: true, lang: 'cs' }, { fetchImpl: inat([{ id: 48978, name: 'Dirona picta', iconic_taxon_name: 'Mollusca' }], []).fetchImpl })).items[0];
  assert.equal(snail.fill.f_group, 'jiní');
});
