// Magic card detail (public/mtg-detail.js): artist credit and Scryfall link next to the picture,
// languages as chips and the Cardmarket price of every printing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const ui = await import('../public/ui.js');
const m = await import('../public/mtg-detail.js');
ui.state.lang = 'cs';
const card = {
  id: 'mtg-2x2-117',
  mtg: { artist: 'Christopher Moeller', scryfall: 'https://scryfall.com/card/2x2/117', back: null, cardmarket: 'https://www.cardmarket.com/en/Magic/Products?idProduct=102', langs: ['en', 'de'] },
  printings: [
    { id: 'mtg-2x2-117:Foil:', variant: 'Foil', lang: 'en' },
    { id: 'mtg-2x2-117:Nonfoil:', variant: 'Nonfoil', lang: 'en' },
    { id: 'mtg-2x2-117:Foil::de', variant: 'Foil', lang: 'de' },
  ],
  prices: [
    { printing_id: 'mtg-2x2-117:Nonfoil:', amount: 0.4, currency: 'EUR', observed: '2026-12-01' },
    { printing_id: 'mtg-2x2-117:Nonfoil:', amount: 0.3, currency: 'EUR', observed: '2026-11-29' },
    { printing_id: 'mtg-2x2-117:Foil:', amount: 0.8, currency: 'EUR', observed: '2026-11-29' },
  ],
};

test('the artist and Scryfall are credited next to the picture', () => {
  const html = m.mtgCredit(card);
  assert.match(html, /Ilustrace: <b>Christopher Moeller<\/b>/);
  assert.match(html, /href="https:\/\/scryfall\.com\/card\/2x2\/117"[^>]*>Scryfall</);
  assert.equal(m.mtgCredit({ id: 'e-1' }), '', 'nothing for Pokémon');
});

test('languages as chips and the latest Cardmarket price per printing', () => {
  assert.equal(m.mtgLangChips(card), '<span class="chip">EN</span><span class="chip">DE</span>');
  const html = m.mtgPrices(card);
  assert.match(html, /Bez foilu · EN<\/span><\/div><b>[^<]*0,4/);
  assert.match(html, /Foil · DE<\/span><\/div><b>—/);
  assert.match(html, /idProduct=102/);
});
