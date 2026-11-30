// Field proposals from label text (public/label-parse.js): barcodes and ISBNs only with a valid
// check digit, the LEGO set number by repetition, piece counts, years and a title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barcodesIn, legoSetNumber, pieceCount, yearIn, titleIn, proposals } from '../public/label-parse.js';

const lego = `LEGO STAR WARS
75192
Millennium Falcon
16+ 7541 pcs/pzs
75192
5 702015 869935
©2017 The LEGO Group`;

test('barcodes: valid check digit only, ISBN-10 becomes ISBN-13, ISBNs first', () => {
  assert.deepEqual(barcodesIn('ISBN 0-14-032872-6').map((x) => x.code), ['9780140328721']);
  assert.deepEqual(barcodesIn('5 702015 869935').map((x) => x.kind), ['ean13']);
  assert.deepEqual(barcodesIn('5 702015 869936'), [], 'a wrong check digit gives nothing');
  const both = barcodesIn('EAN 5702015869935\nISBN 978-0-14-032872-1');
  assert.equal(both[0].kind, 'isbn');
});

test('LEGO box: set number by repetition, pieces, the © year, a title', () => {
  assert.equal(legoSetNumber(lego), '75192');
  assert.equal(pieceCount(lego), 7541);
  assert.equal(yearIn(lego), 2017);
  assert.equal(titleIn(lego), 'Millennium Falcon');
  assert.equal(legoSetNumber('Year 2019 only'), '2019', 'a year only when nothing else is there');
});

test('proposals fill template fields by type and key, common fields last', () => {
  const fields = [
    { key: 'set_number', label: 'Set number', type: 'text' },
    { key: 'pieces', label: 'Pieces', type: 'number' },
    { key: 'code', label: 'EAN', type: 'barcode' },
  ];
  const p = proposals(lego, fields, 'lego');
  assert.deepEqual(p.map((x) => [x.name, x.value]), [
    ['f_set_number', '75192'],
    ['f_pieces', '7541'],
    ['f_code', '5702015869935'],
    ['title', 'Millennium Falcon'],
    ['year_from', '2017'],
  ]);
  assert.equal(p[2].shown, '570 2015 86993 5');
  assert.deepEqual(proposals('', fields, 'lego'), [], 'unreadable text proposes nothing');
  // Outside LEGO a number is not a set number.
  assert.ok(!proposals(lego, fields, 'books').some((x) => x.name === 'f_set_number'));
});
