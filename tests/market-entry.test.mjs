// Public browsing, then a deliberate account action. No browser, real network or personal data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { state, spaceLink } from '../public/ui.js';
import { authView, marketReturn, checkAuthForm } from '../public/account.js';
import { offerNewButton, selectedOfferFirst } from '../public/offers.js';
import { writeButton, messageNewView } from '../public/messages.js';
import { tradesView } from '../public/v2-trades.js';

const query = (html, route, key = '') => {
  const match = [...html.matchAll(/href="#([^"?]+)\?([^"]+)"/g)].find(m => m[1] === route && m[2].includes(key));
  assert.ok(match, 'Expected a ' + route + ' link carrying ' + key);
  return Object.fromEntries(new URLSearchParams(match[2].replaceAll('&amp;', '&')));
};
test.beforeEach(() => {
  state.user = { member: false };
  state.lang = 'en';
  spaceLink.sp = '';
});
test('a guest can switch from registration to login and open the correct unsent message draft', async t => {
  spaceLink.sp = 'mtg';
  const about = 'Fire & Ice (#23) <> "foil"';
  const q = query(writeButton('Misty', about), 'register');
  const login = query(authView(true, q), 'login');
  assert.deepEqual(query(authView(false, login), 'register'), q);
  assert.deepEqual(marketReturn(login), ['message-new', { to: 'Misty', about, sp: 'mtg' }]);
  assert.deepEqual(checkAuthForm({ handle: ' Ash ', password: 'a', ...login }, false), { handle: 'Ash', password: 'a' });
  assert.throws(() => checkAuthForm({ handle: 'Ash', password: '12345678' }, true), /terms_required/);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts.method]);
    return Response.json({ handle: 'Misty' });
  });
  state.user = { member: true, handle: 'Ash' };
  const draft = await messageNewView(marketReturn(login)[1]);
  assert.match(draft, /<textarea[^>]*>[^<]*Fire &amp; Ice/);
  assert.deepEqual(calls, [['/api/v2/messages/with?handle=Misty', 'GET']]);
  assert.match(writeButton('Misty'), /href="#message-new\?/);
  assert.equal(writeButton('Ash'), '');
});
test('an anonymous browse needs only the public offers feed and keeps the selected printing', async t => {
  const calls = [];
  const card = { kind: 'card', card_id: 'a1', printing: 'p7', number: '008', code: '30th', name: 'Sylveon ex', variant: 'Holo' };
  const trader = { handle: 'Misty', id: 12 };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts.method]);
    return Response.json({ q: 'Sylveon', people: [{ trader, total: 1, offers: [card] }],
      lots: [{ slug: 'public-lot', title: 'Mixed', handle: 'Ash', preview: [], count: 2, pct: 80, mode: 'trade' }] });
  });
  const html = await tradesView({ q: 'Sylveon', kind: 'card' });
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /^\/api\/v2\/market-offers\?.*lots=1/);
  assert.equal(calls[0][1], 'GET');
  assert.match(html, /\/lot\/public-lot/);
  assert.match(html, /v2-one-offer/);
  assert.deepEqual(query(html, 'card'), { id: 'a1', seller: '12', want: 'p7' });
  assert.match(html, /30th · #008 · Holo/);
  assert.match(html, /For trade/);
  const q = query(html,'register','next=swap');
  assert.deepEqual(marketReturn(query(authView(true, q), 'login')), ['v2-trade-new', { partner: '12', want: 'p7', sp: '' }]);
  assert.equal(query(html,'register','next=message').about, 'Sylveon ex (30th #008)');
});
test('a query and kind can each be cleared independently, even without results', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ q: 'A & B', people: [], lots: [] }));
  const html = await tradesView({ q: 'A & B', kind: 'sealed' });
  assert.match(html, /href="#trade\?kind=sealed"/);
  assert.match(html, /href="#trade\?q=A\+%26\+B"/);
  assert.match(html, /href="#v2-shops\?q=A\+%26\+B"/);
});
test('the only possible destinations after signing in are known in-app screens', () => {
  assert.deepEqual(marketReturn(query(offerNewButton(),'register')), ['trade', { compose: '1', sp: '' }]);
  assert.deepEqual(marketReturn({ next: 'matches', sp: 'bad' }), ['v2-trades', { tab: 'matches', sp: '' }]);
  for (const q of [{ next: 'https://example.org' }, { next: 'message', to: '<img>' }, { next: 'swap', partner: '-1' }, {}])
    assert.equal(marketReturn(q), null);
  state.user = { member: true, handle: 'Ash' };
  assert.match(offerNewButton(), /data-action="offer-new"/);
});

test('a visit from Market prioritises the selected printing and seller without mutating server order', () => {
  const rows = [{ user_id: 7, printing: 'a' }, { user_id: 8, printing: 'b' }, { user_id: 7, printing: 'b' }];
  const first = selectedOfferFirst(rows, { seller: '7', want: 'b' });
  assert.deepEqual(first, [rows[2], rows[0], rows[1]]);
  assert.equal(selectedOfferFirst(rows, { seller: '7', want: 'gone' }), rows);
  assert.equal(selectedOfferFirst(rows, {}), rows);
});
