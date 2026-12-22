import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserKeys, decrypt } from './push-helpers.mjs';
const dir = mkdtempSync(join(tmpdir(), 'poke-push-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
writeFileSync(
  join(dir, 'calendar.json'),
  JSON.stringify({
    updated: '2026-11-22',
    events: [
      { id: 'en-tomorrow', date: '2026-12-05', region: 'en', kind: 'set', title: 'Tomorrow Set', code: 'TS1', status: 'official', sources: ['https://www.pokemon.com/x'] },
      { id: 'jp-tomorrow', date: '2026-12-05', region: 'jp', kind: 'set', title: 'JP Set', status: 'announced', sources: ['https://x.test'] },
      { id: 'en-rumor', date: '2026-12-05', region: 'en', kind: 'set', title: 'Maybe Set', status: 'rumor', sources: ['https://x.test'] },
      { id: 'en-product', date: '2026-12-05', region: 'en', kind: 'product', title: 'Some Tin', status: 'official', sources: ['https://www.pokemon.com/y'] },
    ],
  }),
);
const { db, one, all, run } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { runPush, vapid, deviceLabel, transport } = await import('../server/v2/notify.mjs');
const { deliver } = await import('../server/v2/webpush.mjs');

const src = 'https://example.test/fixture';
const req = { headers: { host: 'rarityfolio.test', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' } };
const call = (key, u, b = {}) => routes.get(key).fn({ u, b, q: {}, req });
let u, other, phone;
// A fake push service: records what would be posted and answers with `status`.
let status = 201;
const posted = [];
const send = (sub, payload, keys, opts) =>
  deliver(sub, payload, keys, {
    ...opts,
    fetchImpl: async (url, init) => {
      posted.push({ url, sub, body: init.body });
      return new Response(null, { status });
    },
  });
const read = (i) => JSON.parse(decrypt(posted[i].body, phone.privateKey, phone.auth).text);
const alert = (printing, source, amount, updated = "datetime('now')") => {
  run(
    `INSERT INTO seller_offers(source,seller,sku,printing_id,amount,currency,condition,observed,available) VALUES(?,?,?,?,?,?,?,?,1)
     ON CONFLICT(source) DO UPDATE SET amount=excluded.amount,observed=excluded.observed`,
    source,
    'Shop',
    'sku',
    printing,
    amount,
    'CZK',
    'Near Mint',
    new Date().toISOString(),
  );
  run(
    `INSERT INTO wish_alerts(user_id,printing_id,source,details,updated) VALUES(?,?,?,?,${updated})
     ON CONFLICT(user_id,printing_id,source) DO UPDATE SET details=excluded.details,updated=excluded.updated,active=1,seen=0`,
    u,
    printing,
    source,
    JSON.stringify({ offer: { amount, currency: 'CZK', source }, percent: 25 }),
  );
};

before(() => {
  upsertSet({ id: 'p', code: 'PSH', name: 'Push Set', series: 'Test', released: '2026-01-01', source: src });
  const rows = [];
  for (let i = 1; i <= 6; i++) {
    rows.push({ kind: 'card', id: 'p-' + i, set_id: 'p', number: String(i), name: 'Card ' + i, source: src });
    rows.push({ kind: 'printing', id: 'p-' + i + ':N', card_id: 'p-' + i, variant: 'Normal', source: src });
  }
  importRows('fixture', rows);
  u = Number(run("INSERT INTO users(handle,password) VALUES('gary','x')").lastInsertRowid);
  other = Number(run("INSERT INTO users(handle,password) VALUES('red','x')").lastInsertRowid);
  for (let i = 1; i <= 6; i++) run("INSERT INTO wish_items(user_id,printing_id,discount) VALUES(?,?,10)", u, 'p-' + i + ':N');
  phone = browserKeys();
  transport.send = () => assert.fail('every send in tests goes through the fake push service');
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('subscribing stores the device, validates the endpoint and keeps one VAPID key', () => {
  const key = vapid().publicKey;
  assert.throws(() => call('POST push-subscribe', u, { endpoint: 'https://evil.test/x', keys: phone.sub }), /push_endpoint/);
  assert.throws(() => call('POST push-subscribe', u, { endpoint: 'https://web.push.apple.com/a', keys: { p256dh: 'abc', auth: phone.sub.auth } }), /push_key/);
  const s = call('POST push-subscribe', u, { endpoint: 'https://web.push.apple.com/phone', keys: phone.sub, topics: ['wish', 'release', 'nonsense'], lang: 'cs' });
  assert.equal(s.publicKey, key);
  assert.equal(s.devices.length, 1);
  assert.deepEqual(s.devices[0].topics, ['wish', 'release']);
  assert.equal(s.devices[0].agent, 'iOS · Safari');
  assert.equal(one('SELECT subject FROM push_subscriptions').subject, 'https://rarityfolio.test');
  // Same endpoint again updates the row instead of adding one.
  call('POST push-subscribe', u, { endpoint: 'https://web.push.apple.com/phone', keys: phone.sub, topics: ['wish', 'release'], lang: 'cs' });
  assert.equal(all('SELECT * FROM push_subscriptions').length, 1);
  assert.equal(JSON.parse(one("SELECT value FROM meta WHERE key='vapid'").value).publicKey, key);
  assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/130 Safari/537 Edg/130'), 'Windows · Edge');
  // Another user cannot change or remove this device.
  assert.throws(() => call('POST push-topics', other, { endpoint: 'https://web.push.apple.com/phone', topics: [] }), /push_none/);
  call('POST push-unsubscribe', other, { endpoint: 'https://web.push.apple.com/phone' });
  assert.equal(all('SELECT * FROM push_subscriptions').length, 1);
});

test('a wishlist price drop is pushed once, encrypted for the device', async () => {
  alert('p-1:N', 'https://shop.test/p1', 199);
  let r = await runPush({ send });
  assert.deepEqual(r, { messages: 1, sent: 1, failed: 0 });
  const msg = read(0);
  assert.equal(msg.title, 'Hlídaná karta zlevnila');
  assert.match(msg.body, /^Card 1 · PSH 1 · 199(,00)?\s?Kč \(−25 %\)$/);
  assert.equal(msg.url, '/#wishlist?tab=alerts');
  assert.equal(posted[0].url, 'https://web.push.apple.com/phone');
  r = await runPush({ send });
  assert.equal(r.messages, 0, 'nothing twice');
  // A further drop updates the alert and notifies again.
  alert('p-1:N', 'https://shop.test/p1', 149, "datetime('now','+1 second')");
  r = await runPush({ send });
  assert.equal(r.messages, 1);
  // Owned printings and alerts the user has seen stay quiet.
  alert('p-2:N', 'https://shop.test/p2', 99);
  run("UPDATE wish_alerts SET seen=1 WHERE printing_id='p-2:N'");
  assert.equal((await runPush({ send })).messages, 0);
  // Alerts from before the device subscribed are not pushed.
  alert('p-3:N', 'https://shop.test/p3', 99, "datetime('now','-1 day')");
  assert.equal((await runPush({ send })).messages, 0);
  assert.equal(one("SELECT delivered FROM push_log WHERE kind='wish' AND ref LIKE 'p-1:N %' ORDER BY sent DESC LIMIT 1").delivered, 1);
});

test('many drops at once become one summary notification', async () => {
  const before = posted.length;
  for (const i of [3, 4, 5, 6]) alert('p-' + i + ':N', 'https://shop.test/b' + i, 50 + i, "datetime('now','+2 seconds')");
  const r = await runPush({ send });
  assert.equal(r.messages, 1);
  assert.equal(posted.length, before + 1);
  assert.match(read(before).body, /^4 karet/);
  assert.equal(one("SELECT count(*) n FROM push_log WHERE kind='wish' AND ref LIKE '% https://shop.test/b%'").n, 4);
});

test('release reminders the day before, from 9:00 Prague, per region topic', async () => {
  const early = new Date('2026-12-04T07:30:00Z'); // 8:30 in Prague
  assert.equal((await runPush({ send, now: early })).messages, 0);
  const at = new Date('2026-12-04T09:15:00Z');
  const before = posted.length;
  const r = await runPush({ send, now: at });
  assert.equal(r.messages, 1, 'EN set only: JP topic is off, rumours and products are skipped');
  const msg = read(before);
  assert.equal(msg.title, 'Zítra vychází');
  assert.equal(msg.body, 'Tomorrow Set (TS1)');
  assert.equal((await runPush({ send, now: at })).messages, 0);
  call('POST push-topics', u, { endpoint: 'https://web.push.apple.com/phone', topics: ['release-jp'] });
  assert.equal((await runPush({ send, now: at })).messages, 1);
  assert.equal(read(posted.length - 1).title, 'Zítra vychází v Japonsku');
});

test('a device that is down for a while gets the message later; the device that got it gets no copy (K03)', async () => {
  call('POST push-topics', u, { endpoint: 'https://web.push.apple.com/phone', topics: ['wish'] });
  call('POST push-subscribe', u, { endpoint: 'https://web.push.apple.com/tablet', keys: browserKeys().sub, topics: ['wish'], lang: 'cs' });
  let down = true;
  const hits = { phone: 0, tablet: 0 };
  const twoDevices = (sub, payload, keys, opts) =>
    deliver(sub, payload, keys, {
      ...opts,
      fetchImpl: async (url) => {
        const name = url.endsWith('/tablet') ? 'tablet' : 'phone';
        if (name === 'tablet' && down) return new Response(null, { status: 503 });
        hits[name]++;
        return new Response(null, { status: 201 });
      },
    });
  alert('p-2:N', 'https://shop.test/k03', 77, "datetime('now','+4 seconds')");
  let r = await runPush({ send: twoDevices });
  assert.deepEqual([r.sent, r.failed], [1, 1]);
  assert.deepEqual(hits, { phone: 1, tablet: 0 });
  assert.equal(one("SELECT count(*) n FROM push_log WHERE kind='wish' AND ref='p-2:N https://shop.test/k03'").n, 0, 'still open while the tablet waits');
  down = false;
  r = await runPush({ send: twoDevices });
  assert.deepEqual(hits, { phone: 1, tablet: 1 }, 'the tablet gets it now, the phone no second time');
  assert.equal(one("SELECT delivered FROM push_log WHERE kind='wish' AND ref='p-2:N https://shop.test/k03'").delivered, 2);
  r = await runPush({ send: twoDevices });
  assert.equal(r.messages, 0);
  assert.deepEqual(hits, { phone: 1, tablet: 1 });
  call('POST push-unsubscribe', u, { endpoint: 'https://web.push.apple.com/tablet' });
});

test('a subscription the push service dropped is deleted; test pushes are rate limited', async () => {
  call('POST push-topics', u, { endpoint: 'https://web.push.apple.com/phone', topics: ['wish', 'release'] });
  transport.send = send;
  const t = await call('POST push-test', u);
  assert.deepEqual(t, { sent: 1, devices: 1 });
  await assert.rejects(() => call('POST push-test', u), /try_later/);
  status = 410;
  alert('p-1:N', 'https://shop.test/p1', 99, "datetime('now','+3 seconds')");
  const r = await runPush({ send });
  assert.equal(r.failed, 1);
  assert.equal(all('SELECT * FROM push_subscriptions').length, 0);
  await assert.rejects(async () => call('POST push-test', u), /push_none/);
});

test('trades and messages reach the other side once, without the text of the message', async () => {
  status = 201;
  run('DELETE FROM push_subscriptions');
  const sub = (user, name, topics) => call('POST push-subscribe', user, { endpoint: 'https://web.push.apple.com/' + name, keys: phone.sub, topics, lang: 'cs' });
  sub(u, 'gary');
  sub(other, 'red', ['trade']);
  assert.deepEqual(call('GET push', u).devices[0].topics, ['wish', 'trade', 'release'], 'on by default');
  const pass = async () => {
    const from = posted.length;
    await runPush({ send, now: new Date() });
    return posted.slice(from).map((p, i) => [p.url.split('/').pop(), read(from + i)]).filter(([, m]) => /^(trade|message)-/.test(m.tag)).map(([to, m]) => [to, m.title]);
  };
  const id = Number(run('INSERT INTO trade2(a_user,b_user) VALUES(?,?)', u, other).lastInsertRowid);
  assert.deepEqual(await pass(), [['red', 'Nový návrh výměny']]);
  assert.match(read(posted.length - 1).body, /^@gary /);
  assert.equal(read(posted.length - 1).url, '/#v2-trade?id=' + id);
  assert.deepEqual(await pass(), []);
  run("UPDATE trade2 SET state='accepted',accepted=CURRENT_TIMESTAMP WHERE id=?", id);
  assert.deepEqual(await pass(), [['gary', 'Návrh přijat']]);
  run('UPDATE trade2 SET a_done=CURRENT_TIMESTAMP WHERE id=?', id);
  assert.deepEqual(await pass(), [['red', 'Potvrď předání']]);
  // Unread messages: one notification until they are read; the text stays in the app.
  const msg = (from, to, body) => routes.get('POST messages/start').fn({ u: from, b: { to, body }, q: {}, req });
  const { thread } = msg(u, 'red', 'Tajné místo předání');
  msg(u, 'red', 'Ještě jedna');
  assert.deepEqual(await pass(), [['red', 'Nová zpráva']]);
  assert.ok(!JSON.stringify(read(posted.length - 1)).includes('Tajné'));
  msg(u, 'red', 'A další');
  assert.deepEqual(await pass(), []);
  routes.get('GET messages/thread').fn({ u: other, b: {}, q: { id: thread }, req });
  msg(u, 'red', 'Po přečtení');
  assert.deepEqual(await pass(), [['red', 'Nová zpráva']]);
  // The topic can be off, and a blocked collector does not ring.
  call('POST push-topics', u, { endpoint: 'https://web.push.apple.com/gary', topics: ['wish'] });
  msg(other, 'gary', 'Slyšíš?');
  assert.deepEqual(await pass(), []);
  run('INSERT INTO trade2(a_user,b_user) VALUES(?,?)', u, other);
  run('INSERT INTO user_blocks(blocker,blocked) VALUES(?,?)', other, u);
  assert.deepEqual(await pass(), []);
});
