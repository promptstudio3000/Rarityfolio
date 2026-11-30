// Records by barcode from MusicBrainz (server/music.mjs). MusicBrainz is never asked here: fetch is a stub.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-music-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db } = await import('../server/db.mjs');
await import('../server/v2/index.mjs');
const { lookupRecord, tidyRelease, formatOf, pace } = await import('../server/music.mjs');
pace.gap = 0;
pace.backoff = 0;
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const RELEASE = {
  id: 'b84ee12a-09ef-421b-82de-0441a926375b',
  title: 'OK Computer',
  date: '1997-06-16',
  country: 'XE',
  barcode: '724385522925',
  'artist-credit': [{ name: 'Radiohead', joinphrase: '' }],
  'label-info': [{ 'catalog-number': 'NODATA 02', label: { name: 'Parlophone' } }],
  media: [{ format: '12" Vinyl' }, { format: '12" Vinyl' }],
};

test('music: MusicBrainz release → the fields of the music preset', () => {
  const r = tidyRelease(RELEASE);
  assert.equal(r.artist, 'Radiohead');
  assert.equal(r.title, 'OK Computer');
  assert.equal(r.year, 1997);
  assert.equal(r.format, 'LP 12"');
  assert.equal(r.discs, 2);
  assert.equal(r.label, 'Parlophone');
  assert.equal(r.catno, 'NODATA 02');
  assert.equal(r.pressing, 'Evropa 1997');
  assert.equal(r.url, 'https://musicbrainz.org/release/' + RELEASE.id);
  assert.match(r.cover, /^https:\/\/coverartarchive\.org\/release\/b84ee12a/);
  assert.equal(formatOf([{ format: 'CD' }]), 'CD');
  assert.equal(formatOf([{ format: '7" Vinyl' }]), 'EP / SP 7"');
  assert.equal(formatOf([{ format: 'Cassette' }]), 'kazeta');
  assert.equal(formatOf([{ format: 'Digital Media' }]), null);
  assert.equal(tidyRelease({ id: 'x', 'artist-credit': [{ name: 'A', joinphrase: ' & ' }, { name: 'B' }] }).artist, 'A & B');
});

test('music: lookup by barcode asks once, matches UPC with or without the leading 0, caches hits and misses', async () => {
  const asked = [];
  const fetchImpl = async (url, opts) => {
    asked.push(url);
    assert.match(opts.headers['User-Agent'], /Rarityfolio/);
    const q = decodeURIComponent(new URL(url).searchParams.get('query'));
    const releases = q.includes('barcode:724385522925') ? [{ ...RELEASE, barcode: '999' }, RELEASE] : [];
    return new Response(JSON.stringify({ releases }), { status: 200 });
  };
  const r = await lookupRecord('0724385522925', { fetchImpl });
  assert.equal(r.record.title, 'OK Computer', 'a release with another barcode is skipped');
  assert.equal(asked.length, 1);
  const again = await lookupRecord('0724385522925', { fetchImpl });
  assert.equal(again.cached, true);
  assert.equal(asked.length, 1);
  const miss = await lookupRecord('4006381333931', { fetchImpl });
  assert.equal(miss.record, null);
  await lookupRecord('4006381333931', { fetchImpl });
  assert.equal(asked.length, 2, 'a miss is remembered');
  await assert.rejects(lookupRecord('9780140328721', { fetchImpl }), /invalid_barcode/);
  await assert.rejects(lookupRecord('123', { fetchImpl }), /invalid_barcode/);
  const down = async () => new Response('', { status: 503 });
  await assert.rejects(lookupRecord('5012345678900', { fetchImpl: down }), /music_lookup_failed/);
});

test('music: a busy MusicBrainz (503) is asked again, at most three times', async () => {
  let n = 0;
  const busyOnce = async () => (++n === 1 ? new Response('busy', { status: 503, headers: { 'Retry-After': '1' } }) : new Response(JSON.stringify({ releases: [{ ...RELEASE, barcode: '5099902987125' }] }), { status: 200 }));
  const r = await lookupRecord('5099902987125', { fetchImpl: busyOnce });
  assert.equal(r.record.artist, 'Radiohead');
  assert.equal(n, 2);
  let m = 0;
  const alwaysBusy = async () => (m++, new Response('busy', { status: 503 }));
  await assert.rejects(lookupRecord('5012345678900', { fetchImpl: alwaysBusy }), /music_lookup_failed/);
  assert.equal(m, 3);
  let k = 0;
  const notFound = async () => (k++, new Response('', { status: 400 }));
  await assert.rejects(lookupRecord('4008400401621', { fetchImpl: notFound }), /music_lookup_failed/);
  assert.equal(k, 1, 'other errors are not retried');
});
