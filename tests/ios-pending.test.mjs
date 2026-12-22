import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';

const script = readFileSync(new URL('../ios/web/rarityfolio-offline.js', import.meta.url), 'utf8');

// Load the unmodified bridge with async transactions, a simulated connection and controlled prompts.
async function device() {
  const d = { online: true, accept: false, status: 200, queue: [], requests: [], prompts: [] };
  const handlers = {};
  const indexedDB = { open() {
    const req = { result: { transaction(name) {
      const t = { objectStore() { return {
        getAll: () => ({ result: name === 'queue' ? d.queue.slice() : [] }),
        count: () => ({ result: d.queue.length }),
        add: value => d.queue.push({ seq:1, ...value }),
        clear: () => { if (name === 'queue') d.queue = []; },
        delete: seq => { d.queue = d.queue.filter(item => item.seq !== seq); },
      }; } };
      queueMicrotask(() => d.broken ? t.onerror() : t.oncomplete());
      return t;
    } } };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
  const window = {
    indexedDB, RarityfolioNative: { base: 'https://example.test' },
    addEventListener(name, fn) { handlers[name] = fn; },
    confirm(text) { d.prompts.push(text); return d.accept; },
    async fetch(url, init) {
      d.requests.push({ url, init });
      return new Response(JSON.stringify(d.response || {}), { status:d.status });
    },
  };
  runInNewContext(script, {
    window, indexedDB, Request, Response, Headers, URL, location:{ origin:'capacitor://localhost' },
    document:{ addEventListener() {} }, navigator:{ get onLine() { return d.online; } },
    localStorage:{ getItem: () => 'cs' }, setInterval() {}, setTimeout() {}, clearTimeout() {},
  });
  await setImmediate();
  d.post = (path, data = {}) => window.fetch('/api/' + path, { method:'POST', body:JSON.stringify(data), rarityfolioOwner:27, rarityfolioHandle:"pilot" });
  d.sync = async () => { handlers.online(); await setImmediate(); };
  return d;
}

test('cancel, failure and a successful confirmed account change treat unsent changes differently', async () => {
  const d = await device();
  d.online = false;
  await d.post('holding', { key:'fixture', printing:'test', delta:1 });
  assert.equal(d.queue.length,1);
  assert.equal(d.queue[0].owner,27);
  assert.equal((await d.post('logout')).status,503);
  d.online = true;
  for (const action of ['logout','register','login','reset-password','account/delete']) {
    assert.equal((await d.post(action)).status,409);
    assert.equal(d.queue.length,1);
  }
  assert.equal(d.requests.length,0);
  assert.match(d.prompts[0], /neodeslané změny \(1\)/);
  d.accept = true;
  d.status = 401;
  assert.equal((await d.post('login')).status,401);
  assert.equal(d.queue.length,1);
  d.status = 200;
  assert.equal((await d.post('logout')).status,200);
  assert.equal(d.queue.length,0);
});

test('a session conflict keeps the iOS queue intact and a later successful replay clears it', async () => {
  const d = await device();
  d.queue.push({ owner:5, seq:1, path:'holding', body:'{}' });
  d.status = 409;
  await d.sync();
  assert.equal(d.requests[0].init.headers['X-Rarityfolio-Owner'],'5');
  assert.equal(d.queue.length,1);
  d.status = 200;
  await d.sync();
  assert.equal(d.queue.length,0);
  d.queue.push({seq:2,path:'holding',body:'{}'});
  await d.sync();
  assert.equal(d.requests.length,2);
  assert.equal(d.queue.length,1);
});

test('a storage error or a simultaneous write cannot silently discard the iOS queue', async () => {
  const d = await device();
  d.broken = true;
  assert.equal((await d.post('logout')).status,409);
  d.broken = false;
  const saving = d.post('holding', { key:'fixture', delta:1 });
  assert.equal((await d.post('logout')).status,409);
  await saving;
  assert.equal(d.requests.length,1);
  assert.equal(d.requests[0].url,'/api/holding');
});

test('after expiry the original member can sign back in without discarding pending changes', async () => {
  const d = await device();
  d.online = false;
  await d.post('holding', { key:'fixture', printing:'test', delta:1 });
  d.online = true;
  assert.equal((await d.post('login', { handle:'pilot' })).status,200);
  assert.equal(d.prompts.length,0);
  assert.equal(JSON.parse(d.requests[0].init.body).pendingOwner,27);
  assert.equal(d.queue.length,1);
  await d.sync();
  assert.equal(d.queue.length,0);
});

test('a queued photo stays on the iPhone after a quota refusal, then syncs when there is room', async () => {
  const d = await device();
  d.queue.push({owner:23,seq:1,path:'v2/copy-photo',body:'{"id":37}'});
  d.status=413;
  d.response={error:'storage_full'};
  await d.sync();
  assert.equal(d.queue.length,1);
  d.status=200;
  d.response={ok:true};
  await d.sync();
  assert.equal(d.queue.length,0);
});
