// Universal cascading scanners, lookups & audit fixes:
// Books (Open Library → Google Books), Music (MusicBrainz → Discogs + catno),
// Products (Open Food/Products Facts → UPCitemdb), LEGO (Rebrickable + Brickognize),
// Games (IGDB → Wikidata), Nature (iNaturalist/GBIF → Local model → Pl@ntNet → Vision AI),
// Universal OCR+AI Item Scanner, Label parser upgrades, and ECB coin mintage fix.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-univ-scan-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.OLLAMA_API_KEY = 'test-ollama';
process.env.REBRICKABLE_API_KEY = 'test-rebrick';
process.env.PLANTNET_API_KEY = 'test-plantnet';
process.env.DISCOGS_TOKEN = 'test-discogs';
process.env.RARITYFOLIO_PLANTNET = 'on';

const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/index.mjs').then(() => import('../server/v2/routes.mjs'));
const { lookupIsbn } = await import('../server/isbn.mjs');
const { lookupRecord, lookupMusicCatno, pace } = await import('../server/music.mjs');
const { lookupBarcode, parseVolumeMl } = await import('../server/products-lookup.mjs');
const { lookupLegoSet, recognizeLegoVisual } = await import('../server/lego.mjs');
const { lookupGame } = await import('../server/games-lookup.mjs');
const { searchNatureTaxa, identifyNature } = await import('../server/nature.mjs');
const { scanItem } = await import('../server/item-scan.mjs');
const { catalogue: coinCatalogue } = await import('../server/coins-catalogue.mjs');
const { proposals, volumeMlIn, abvIn, scaleIn, latinNameIn } = await import('../public/label-parse.js');

pace.gap = 0;
pace.backoff = 0;

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const jpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000)]).toString('base64');

let ann, noConsent, legoSpace, drinksSpace, plantsSpace, mushroomsSpace, ncPlants, ncDrinks;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  noConsent = Number(run("INSERT INTO users(handle,password,visible) VALUES('noconsent','x',1)").lastInsertRowid);
  run('INSERT INTO ai_consent(user_id) VALUES(?)', ann);
  legoSpace = call('POST collections', ann, { name: 'LEGO', preset: 'lego' }).id;
  drinksSpace = call('POST collections', ann, { name: 'Whisky', preset: 'drinks' }).id;
  plantsSpace = call('POST collections', ann, { name: 'Rostliny', preset: 'plants' }).id;
  mushroomsSpace = call('POST collections', ann, { name: 'Houby', preset: 'mushrooms' }).id;
  ncPlants = call('POST collections', noConsent, { name: 'Rostliny', preset: 'plants' }).id;
  ncDrinks = call('POST collections', noConsent, { name: 'Whisky', preset: 'drinks' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('ECB coin catalog mintages are fixed (no truncated <1000 or 0 values)', () => {
  const ecb = coinCatalogue().types.filter((t) => t.ref.startsWith('ecb:'));
  assert.ok(ecb.length > 400);
  const va2004 = ecb.find((t) => t.ref === 'ecb:2004-VA-1');
  assert.equal(va2004?.mintage, 100000);
  const bad = ecb.filter((t) => t.mintage != null && t.mintage < 1000);
  assert.equal(bad.length, 0, 'no ECB commemorative coin should have mintage < 1000');
});

test('ISBN lookup falls back to Google Books when Open Library returns 404', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(String(url));
    if (String(url).includes('openlibrary.org')) return new Response('{}', { status: 404 });
    return new Response(
      JSON.stringify({
        items: [
          {
            volumeInfo: {
              title: 'R.U.R.',
              authors: ['Karel Čapek'],
              publisher: 'Aventinum',
              publishedDate: '1920',
              pageCount: 112,
              infoLink: 'https://books.google.com/books?id=rur',
            },
          },
        ],
      }),
      { status: 200 },
    );
  };
  const r = await lookupIsbn('9788073901189', { fetchImpl });
  assert.equal(r.book?.title, 'R.U.R.');
  assert.deepEqual(r.book?.authors, ['Karel Čapek']);
  assert.equal(r.book?.source, 'googlebooks');
  assert.ok(seen.some((u) => u.includes('googleapis.com/books')));
});

test('Music lookup falls back to Discogs on barcode miss and supports catno lookup', async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes('musicbrainz.org')) return new Response(JSON.stringify({ releases: [] }), { status: 200 });
    return new Response(
      JSON.stringify({
        results: [
          {
            title: 'Pink Floyd - Animals',
            year: '1977',
            format: ['Vinyl', 'LP', 'Album'],
            label: ['Harvest'],
            catno: 'SHVL 815',
            country: 'UK',
            uri: '/release/12345',
          },
        ],
      }),
      { status: 200 },
    );
  };
  const r1 = await lookupRecord('5099902987613', { fetchImpl });
  assert.equal(r1.record?.artist, 'Pink Floyd');
  assert.equal(r1.record?.title, 'Animals');
  assert.equal(r1.record?.format, 'LP 12"');
  assert.equal(r1.record?.source, 'discogs');

  const r2 = await lookupMusicCatno('SHVL 815', { fetchImpl });
  assert.equal(r2.record?.catno, 'SHVL 815');
  assert.equal(r2.record?.source, 'discogs');
});

test('General barcode lookup cascades Open Food/Products Facts → UPCitemdb and caches', async () => {
  assert.equal(parseVolumeMl('0,7 l'), 700);
  assert.equal(parseVolumeMl('75 cl'), 750);
  assert.equal(parseVolumeMl('500 ml'), 500);
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    if (String(url).includes('openfoodfacts.org')) {
      return new Response(
        JSON.stringify({
          status: 1,
          product: {
            product_name: 'Lagavulin 16 Years Old',
            brands: 'Lagavulin',
            quantity: '700 ml',
            countries: 'Scotland',
            nutriments: { alcohol: 43 },
          },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ status: 0 }), { status: 200 });
  };
  const r = await lookupBarcode('5000281005409', { preset: 'drinks', fetchImpl });
  assert.equal(r.product?.title, 'Lagavulin 16 Years Old');
  assert.equal(r.product?.volume, 700);
  assert.equal(r.product?.abv, 43);
  assert.equal(r.product?.source, 'openfoodfacts');
  // Second call hits SQLite cache without network.
  const c0 = calls;
  const cached = await lookupBarcode('5000281005409', { preset: 'drinks', fetchImpl });
  assert.equal(cached.cached, true);
  assert.equal(calls, c0);
});

test('LEGO Rebrickable lookup & Brickognize visual recognition (with AI consent guard)', async () => {
  // A number the offline catalogue does not have (a set newer than the snapshot) is asked of the API.
  const r = await lookupLegoSet('999001', {
    fetchImpl: async (url) => {
      if (String(url).includes('/sets/')) {
        return new Response(JSON.stringify({ set_num: '999001-1', name: 'Millennium Falcon', year: 2017, num_parts: 7541, theme_id: 158, set_url: 'https://rebrickable.com/sets/999001-1/' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 158, name: 'Star Wars' }), { status: 200 });
    },
  });
  assert.equal(r.set?.title, 'Millennium Falcon');
  assert.equal(r.set?.pieces, 7541);
  assert.equal(r.set?.theme, 'Star Wars');

  await assert.rejects(recognizeLegoVisual(ann, { space: drinksSpace, image: jpeg }), /wrong_collection/);
  const ncLego = call('POST collections', noConsent, { name: 'LEGO', preset: 'lego' }).id;
  await assert.rejects(recognizeLegoVisual(noConsent, { space: ncLego, image: jpeg }), /ai_consent_required/);
  const vis = await recognizeLegoVisual(ann, { space: legoSpace, image: jpeg }, {
    fetchImpl: async () => new Response(JSON.stringify({ items: [{ id: 'sw0001', name: 'Battle Droid', type: 'fig', score: 0.94 }] }), { status: 200 }),
  });
  assert.equal(vis.items[0].name, 'Battle Droid');
  assert.equal(vis.source, 'brickognize');
});

test('Video game lookup falls back to Wikidata when IGDB is not configured', async () => {
  const r = await lookupGame('Ocarina of Time', {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          search: [{ id: 'Q213911', label: 'The Legend of Zelda: Ocarina of Time', description: '1998 action-adventure video game' }],
        }),
        { status: 200 },
      ),
  });
  assert.equal(r.games[0].title, 'The Legend of Zelda: Ocarina of Time');
  assert.equal(r.games[0].year, 1998);
  assert.equal(r.games[0].source, 'wikidata');
});

test('Nature identification cascades: free taxonomy → local model → Pl@ntNet → AI + safety warning', async () => {
  // Level 1: free taxonomy search via iNaturalist
  const tx = await searchNatureTaxa('Quercus robur', {
    kind: 'plants',
    lang: 'cs',
    fetchImpl: async () =>
      new Response(JSON.stringify({ results: [{ id: 56133, name: 'Quercus robur', preferred_common_name: 'dub letní', iconic_taxon_name: 'Plantae' }] }), { status: 200 }),
  });
  assert.equal(tx.taxa[0].common, 'dub letní');
  assert.equal(tx.taxa[0].latin, 'Quercus robur');

  // Visual cascade requires AI consent
  await assert.rejects(identifyNature(noConsent, { space: ncPlants, kind: 'plants', image: jpeg, forceVisual: true }), /ai_consent_required/);

  // Level 3: Pl@ntNet used for plants when local scan-service is unavailable (no Ollama AI call spent!)
  let usedOllama = false;
  const pn = await identifyNature(ann, { space: plantsSpace, kind: 'plants', organ: 'leaf', image: jpeg, forceVisual: true, lang: 'cs' }, {
    fetchImpl: async (url) => {
      const s = String(url);
      if (s.includes('127.0.0.1:4389')) throw new Error('offline');
      if (s.includes('ollama.com')) { usedOllama = true; throw new Error('should not call ollama'); }
      if (s.includes('plantnet.org')) {
        return new Response(JSON.stringify({ results: [{ score: 0.88, species: { scientificNameWithoutAuthor: 'Quercus robur', commonNames: ['Dub letní'], family: { scientificNameWithoutAuthor: 'Fagaceae' } } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ results: [{ id: 56133, name: 'Quercus robur', preferred_common_name: 'dub letní' }] }), { status: 200 });
    },
  });
  assert.equal(pn.via, 'plantnet');
  assert.equal(usedOllama, false);
  assert.equal(pn.candidates[0].latin, 'Quercus robur');
  assert.equal(pn.warning, 'plants');

  // Level 4: Mushrooms skip Pl@ntNet → use Vision AI + verify against iNaturalist + carry POZOR warning
  const mush = await identifyNature(ann, { space: mushroomsSpace, kind: 'mushrooms', image: jpeg, forceVisual: true, lang: 'cs' }, {
    fetchImpl: async (url) => {
      const s = String(url);
      if (s.includes('127.0.0.1:4389')) throw new Error('offline');
      if (s.includes('ollama.com')) {
        return new Response(JSON.stringify({ message: { content: JSON.stringify({ is_match: true, common_name: 'Hřib smrkový', latin_name: 'Boletus edulis', confidence: 0.91, notes: 'bílý třeň se síťkou' }) } }), { status: 200 });
      }
      return new Response(JSON.stringify({ results: [{ id: 48701, name: 'Boletus edulis', preferred_common_name: 'hřib smrkový' }] }), { status: 200 });
    },
  });
  assert.equal(mush.via, 'ai');
  assert.equal(mush.form.f_latin, 'Boletus edulis');
  assert.equal(mush.warning, 'mushrooms');
  assert.equal(mush.read.edibility, undefined, 'the model is never asked whether a mushroom is edible');
});

test('Nature and item scanners stay in their own kind of collection', async () => {
  const offline = async () => {
    throw new Error('no outside call expected');
  };
  // The kind comes from the collection, not from the request.
  await assert.rejects(identifyNature(ann, { space: drinksSpace, kind: 'plants', image: jpeg, forceVisual: true }, { fetchImpl: offline }), /wrong_collection/);
  const coins = call('POST collections', ann, { name: 'Mince', kind: 'coins' }).id;
  await assert.rejects(scanItem(ann, { space: coins, image: jpeg }, { fetchImpl: offline }), /wrong_collection/);
  await assert.rejects(scanItem(ann, { space: plantsSpace, image: jpeg }, { fetchImpl: offline }), /wrong_collection/);
  // Somebody else's collection is not found at all.
  await assert.rejects(scanItem(noConsent, { space: drinksSpace, image: jpeg }, { fetchImpl: offline }), /collection_not_found/);
});

test('Universal item scanner short-circuits to free catalog before spending AI, and maps AI fields', async () => {
  // Short-circuit: LEGO set number in OCR resolves via Rebrickable cache (0 AI calls, even without consent!)
  const freeLego = await scanItem(ann, { space: legoSpace, ocrText: 'LEGO 75192 Star Wars', lang: 'cs' }, {
    fetchImpl: async () => { throw new Error('should hit Rebrickable cache'); },
  });
  assert.equal(freeLego.via, 'rebrickable');
  assert.equal(freeLego.form.title, 'Millennium Falcon');

  // Escalation to AI requires consent
  await assert.rejects(scanItem(noConsent, { space: ncDrinks, image: jpeg }), /ai_consent_required/);

  // Escalation to AI maps preset fields accurately
  const aiRes = await scanItem(ann, { space: drinksSpace, image: jpeg, ocrText: 'Laphroaig 10yo 700ml 40% vol', lang: 'en' }, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              title: 'Laphroaig 10 Year Old',
              country: 'Scotland',
              fields: { drink: 'Whisky', producer: 'Laphroaig', age: 10, volume: 700, abv: 40 },
              confidence: 0.93,
            }),
          },
        }),
        { status: 200 },
      ),
  });
  assert.equal(aiRes.via, 'ai');
  assert.equal(aiRes.form.title, 'Laphroaig 10 Year Old');
  assert.equal(aiRes.form.f_age, '10');
  assert.equal(aiRes.form.f_volume, '700');
  assert.equal(aiRes.form.f_abv, '40');
});

test('Label parser extracts bottle volume, ABV, car scale and Latin species names', () => {
  assert.equal(volumeMlIn('Single Malt 0,7 l 43% vol'), 700);
  assert.equal(abvIn('Single Malt 0,7 l 43% vol'), 43);
  assert.equal(scaleIn('Hot Wheels Porsche 1:64 Diecast'), '1:64');
  assert.equal(latinNameIn('Botanical Garden: Quercus robur (Oak)'), 'Quercus robur');
  const props = proposals('Lagavulin 700 ml 43% vol 2018', [{ key: 'volume', label: 'Objem', type: 'number' }, { key: 'abv', label: 'Alkohol', type: 'number' }], 'drinks');
  assert.ok(props.some((p) => p.name === 'f_volume' && p.value === '700'));
  assert.ok(props.some((p) => p.name === 'f_abv' && p.value === '43'));
});
