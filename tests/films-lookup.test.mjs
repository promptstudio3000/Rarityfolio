// Films and series by name from Wikidata (server/films-lookup.mjs) and the search of a film
// collection (server/find.mjs). Wikidata is never asked here: the answers are shaped like the
// ones it gave for "inception" on 2026-12-25, cut down to what is read.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-films-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { lookupFilm, tidyFilm } = await import('../server/films-lookup.mjs');
const { findItems, saveFound, foundFilm } = await import('../server/find.mjs');
const { resetLookupLimit } = await import('../server/lookup-quota.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, films;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  films = call('POST collections', ann, { name: 'films', preset: 'films', lang: 'en' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const item = (id) => ({ mainsnak: { snaktype: 'value', datavalue: { value: { 'entity-type': 'item', id }, type: 'wikibase-entityid' } }, rank: 'normal' });
const time = (t, rank = 'normal') => ({ mainsnak: { snaktype: 'value', datavalue: { value: { time: t, precision: 11 }, type: 'time' } }, rank });
const text = (v) => ({ mainsnak: { snaktype: 'value', datavalue: { value: v, type: 'string' } }, rank: 'normal' });
const INCEPTION = {
  id: 'Q25188',
  labels: { en: { language: 'en', value: 'Inception' }, cs: { language: 'cs', value: 'Počátek' } },
  descriptions: { en: { language: 'en', value: '2010 film directed by Christopher Nolan' } },
  claims: {
    P31: [item('Q11424')],
    P57: [item('Q25191')],
    P577: [time('+2010-07-16T00:00:00Z'), time('+2010-07-08T00:00:00Z'), time('+1999-01-01T00:00:00Z', 'deprecated')],
    P2047: [{ mainsnak: { snaktype: 'value', datavalue: { value: { amount: '+148', unit: 'http://www.wikidata.org/entity/Q7727' }, type: 'quantity' } }, rank: 'normal' }],
    P495: [item('Q145'), item('Q30')],
    P136: [item('Q496523'), item('Q471839'), item('Q2484376')],
    P345: [text('tt1375666')],
    P1476: [{ mainsnak: { snaktype: 'value', datavalue: { value: { text: 'Inception', language: 'en' }, type: 'monolingualtext' } }, rank: 'normal' }],
  },
  sitelinks: { cswiki: { site: 'cswiki', title: 'Počátek (film)' }, enwiki: { site: 'enwiki', title: 'Inception' } },
};
// A short film with no release date and no article: the year comes from its description.
const SHORT = {
  id: 'Q85520081',
  labels: { en: { language: 'en', value: 'Inception' } },
  descriptions: { en: { language: 'en', value: '2014 Short film directed by Danial Hajibarat' } },
  claims: { P31: [item('Q24862')], P57: [item('Q84701006')], P2047: [{ mainsnak: { snaktype: 'value', datavalue: { value: { amount: '+11', unit: 'http://www.wikidata.org/entity/Q7727' } } }, rank: 'normal' }] },
  sitelinks: {},
};
const SERIES = { id: 'Q1079', labels: { en: { language: 'en', value: 'Breaking Bad' } }, descriptions: {}, claims: { P31: [item('Q5398426')], P577: [time('+2008-01-20T00:00:00Z')] }, sitelinks: { enwiki: { site: 'enwiki', title: 'Breaking Bad' } } };
const NAMES = {
  Q25191: { labels: { en: { value: 'Christopher Nolan' }, cs: { value: 'Christopher Nolan' } } },
  Q84701006: { labels: { en: { value: 'Danial Hajibarat' } } },
  Q145: { labels: { en: { value: 'United Kingdom' }, cs: { value: 'Spojené království' } } },
  Q30: { labels: { en: { value: 'United States' }, cs: { value: 'Spojené státy americké' } } },
  Q496523: { labels: { en: { value: 'heist film' }, cs: { value: 'film o loupeži' } } },
  Q471839: { labels: { en: { value: 'science fiction film' }, cs: { value: 'sci-fi film' } } },
};
/** Wikidata: what was asked, and the three answers of one search. */
function wikidata(entities = { Q25188: INCEPTION, Q85520081: SHORT }) {
  const asked = [];
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams;
    asked.push(Object.fromEntries(q));
    const body =
      q.get('action') === 'query' ? { query: { search: Object.keys(entities).map((title) => ({ ns: 0, title })) } }
      : q.get('props') === 'labels' ? { entities: Object.fromEntries(q.get('ids').split('|').map((id) => [id, NAMES[id] || { id, missing: '' }])) }
      : { entities };
    return { ok: true, status: 200, json: async () => body };
  };
  return { asked, fetchImpl };
}
const down = async () => ({ ok: false, status: 429, json: async () => ({}) });

test('a film is read from its Wikidata entity: first release, director, length, links', () => {
  const names = new Map(Object.entries(NAMES).map(([id, x]) => [id, x.labels.en.value]));
  assert.deepEqual(tidyFilm(INCEPTION, names, 'en'), {
    id: 'Q25188', title: 'Inception', original: null, kind: 'film', year: 2010, directors: ['Christopher Nolan'], countries: ['United Kingdom', 'United States'],
    genres: ['heist film', 'science fiction film'], minutes: 148, url: 'https://en.wikipedia.org/wiki/Inception', imdb: 'https://www.imdb.com/title/tt1375666/',
  });
  // In another language: its label and its article, and the original title beside it.
  const cs = tidyFilm(INCEPTION, names, 'cs');
  assert.deepEqual([cs.title, cs.original, cs.url], ['Počátek', 'Inception', 'https://cs.wikipedia.org/wiki/Po%C4%8D%C3%A1tek_(film)']);
  const short = tidyFilm(SHORT, names, 'cs');
  assert.deepEqual([short.title, short.year, short.minutes, short.url, short.imdb], ['Inception', 2014, 11, 'https://www.wikidata.org/wiki/Q85520081', null]);
  assert.equal(tidyFilm(SERIES, names).kind, 'series');
  assert.equal(tidyFilm({ id: 'Q1', labels: {}, claims: {} }, names), null, 'nothing to call it: not shown');
});

test('one search asks Wikidata three times, only for films and series, and keeps the answer', async () => {
  const wd = wikidata();
  const r = await lookupFilm('  Inception ', { lang: 'cs', fetchImpl: wd.fetchImpl });
  assert.deepEqual(r.films.map((f) => [f.title, f.year, f.directors.join()]), [['Počátek', 2010, 'Christopher Nolan'], ['Inception', 2014, 'Danial Hajibarat']]);
  assert.equal(wd.asked.length, 3);
  assert.match(wd.asked[0].srsearch, /^Inception haswbstatement:P31=Q11424\|P31=Q24862\|/);
  assert.deepEqual([wd.asked[1].ids, wd.asked[1].languages, wd.asked[1].sitefilter], ['Q25188|Q85520081', 'cs|en', 'cswiki|enwiki']);
  assert.equal(wd.asked[2].props, 'labels');
  // The same words again cost nothing; another language is another answer.
  assert.equal((await lookupFilm('inception', { lang: 'cs', fetchImpl: down })).cached, true);
  assert.equal((await lookupFilm('inception', { lang: 'en', fetchImpl: down })).failed, true);
  // A pornographic parody of the same name is not offered.
  const parody = { ...SHORT, id: 'Q50412717', claims: { ...SHORT.claims, P136: [item('Q185529')] } };
  const three = wikidata({ Q25188: INCEPTION, Q50412717: parody, Q1079: SERIES });
  assert.deepEqual((await lookupFilm('inception parody', { fetchImpl: three.fetchImpl })).films.map((f) => f.id), ['Q25188', 'Q1079']);
  // Search operators typed into the name do not change the question.
  const odd = wikidata({});
  assert.deepEqual((await lookupFilm('alien: "covenant" | haswbstatement', { fetchImpl: odd.fetchImpl })).films, []);
  assert.match(odd.asked[0].srsearch, /^alien covenant haswbstatement haswbstatement:P31=/);
  assert.equal(odd.asked.length, 1, 'nothing found: nothing more is asked');
  assert.equal((await lookupFilm('alien: "covenant" | haswbstatement', { fetchImpl: down })).cached, true, 'a miss is remembered for a day');
});

test('Wikidata not answering is not "no such film", at any of the three questions', async () => {
  assert.equal((await lookupFilm('blade runner', { fetchImpl: down })).failed, true);
  let n = 0;
  const wd = wikidata();
  const second = async (url) => (++n === 2 ? down() : wd.fetchImpl(url));
  assert.equal((await lookupFilm('blade runner', { fetchImpl: second })).failed, true);
  n = 0;
  const third = async (url) => (++n === 3 ? down() : wd.fetchImpl(url));
  assert.equal((await lookupFilm('blade runner', { fetchImpl: third })).failed, true);
  // Nothing was remembered, so the next try asks again and gets it.
  assert.equal((await lookupFilm('blade runner', { fetchImpl: wd.fetchImpl })).films.length, 2);
});

test('a film collection is searched by name only when asked, and a found film fills the form', async () => {
  resetLookupLimit?.();
  const wd = wikidata();
  const typed = await findItems(ann, { sp: films, q: 'inception' }, { fetchImpl: wd.fetchImpl });
  assert.deepEqual([typed.items.length, typed.ask, wd.asked.length], [0, 'Wikidata', 0]);
  const r = await findItems(ann, { sp: films, q: 'inception', ask: true, lang: 'cs' }, { fetchImpl: wd.fetchImpl });
  assert.equal(r.total, 2);
  const [hit] = r.items;
  assert.deepEqual([hit.kind, hit.ref, hit.title, hit.source, hit.image], ['film', 'wd:Q25188', 'Počátek', 'Wikidata', null]);
  assert.deepEqual(hit.sub, ['Inception', 2010, 'Christopher Nolan']);
  assert.deepEqual(hit.fill, { year_from: 2010, f_director: 'Christopher Nolan', f_genre: 'film o loupeži, sci-fi film', f_runtime: 148, f_link: 'https://cs.wikipedia.org/wiki/Po%C4%8D%C3%A1tek_(film)' });
  await assert.rejects(findItems(ann, { sp: films, q: 'solaris', ask: true }, { fetchImpl: down }), /catalog_lookup_failed/);
  // Saved straight from the card: the item carries what the film template has fields for.
  const saved = saveFound(ann, { space: films, item: hit });
  const it = call('GET item', ann, {}, { id: saved.id });
  assert.deepEqual([it.title, it.year_from, it.fields.director, it.fields.genre, Number(it.fields.runtime)], ['Počátek', 2010, 'Christopher Nolan', 'film o loupeži, sci-fi film', 148]);
  assert.equal(it.fields.link, hit.url);
  // A series without a director says its genre instead; nothing unknown is filled.
  const bare = foundFilm({ id: 'Q1079', title: 'Breaking Bad', original: null, kind: 'series', year: 2008, directors: [], countries: [], genres: [], minutes: null, url: 'https://en.wikipedia.org/wiki/Breaking_Bad', imdb: null });
  assert.deepEqual([bare.sub, Object.keys(bare.fill)], [[2008], ['year_from', 'f_link']]);
});
