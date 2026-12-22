// Exercise the real request handler and view functions without binding a TCP port.
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from 'node:http';
import { Readable, Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-prelaunch-'));
process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_MEDIA = join(dir, 'media');
process.env.RARITYFOLIO_PLUS_BETA = '0';
process.env.RARITYFOLIO_FINAL = '0';
let handle;
const listen = mock.method(Server.prototype, 'listen', function () {
  handle = this.listeners('request')[0];
  return this;
});
try { await import('../server/main.mjs'); } finally { listen.mock.restore(); }
const { db, run, one } = await import('../server/db.mjs');
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

function session() {
  let cookie = '';
  return async (url, opts = {}) => {
    const headers = { host: 'local.test', cookie, ...Object.fromEntries(new Headers(opts.headers)) };
    const req = Object.assign(Readable.from(opts.body ? [Buffer.from(opts.body)] : []),
      { url, headers, method: opts.method || 'GET', socket: { remoteAddress: '127.0.0.1' } });
    const h = new Headers();
    const chunks = [];
    const res = Object.assign(new Writable({write(chunk, encoding, done) { chunks.push(chunk); done(); }}), {
      setHeader: (k,v) => h.set(k,v), getHeader: (k) => h.get(k),
      writeHead(status, extra={}) {
        this.status = status;
        this.headersSent = true;
        for (const [k,v] of Object.entries(extra)) h.set(k,v);
      },
    });
    const done = finished(res);
    await handle(req,res);
    await done;
    if (h.get('set-cookie')) cookie = h.get('set-cookie').split(';')[0];
    return new Response(chunks.length ? Buffer.concat(chunks) : null, { status:res.status, headers:h });
  };
}

test('public support and legal navigation are available before login, also on HEAD', async () => {
  const request = session();
  const help = await request('/support/');
  assert.equal(help.status, 200);
  const html = await help.text();
  assert.match(html, /Help in English/);
  assert.match(html, /mailto:promptstudio3000@gmail\.com/);
  assert.doesNotMatch(html, /kontakt připravujeme/);
  assert.equal(await (await request('/support', { method:'HEAD' })).text(), '');
  for (const page of ['/terms', '/privacy']) assert.match(await (await request(page)).text(), /href="\/support"/);
});

test('the first guest can choose a collection, browse empty states and register with the selection intact', async () => {
  globalThis.fetch = session();
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const el = () => ({ setAttribute() {}, append() {}, appendChild() {}, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
  globalThis.addEventListener = () => {};
  globalThis.window = globalThis;
  globalThis.MutationObserver = class { observe() {} };
  globalThis.location = { search: '', hash: '', pathname: '/' };
  globalThis.document = { createElement: el, head: el(), body: el(), documentElement: el(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  const { state, api, storagePanel } = await import('../public/ui.js');
  const { interestsView } = await import('../public/collections-views.js');
  const { loadSpaces, preferredSpace } = await import('../public/collections.js');
  const { catalogue, home } = await import('../public/views.js');
  const { tradesView } = await import('../public/v2-trades.js');
  const { valueView } = await import('../public/v2-value.js');
  state.lang = 'cs';
  state.user = await api('start', { lang:'cs' });
  assert.equal(state.user.member, false);
  state.opts = await api('options');
  state.featured = { cards:[] };
  state.art = {};
  await loadSpaces();
  const chooser = await interestsView({ welcome:'1' });
  assert.match(chooser, /Co sbíráš/);
  assert.match(chooser, /#login/);
  for (const name of ['pokemon','coins','lego','books'])
    assert.equal(chooser.split('value="' + name + '"').length, 2, name);
  assert.match(await home(), /Přidej první kartu/);
  assert.match(await catalogue('missing', {}), /Kterou edici/);
  assert.doesNotMatch(await catalogue('missing', {scope:'all'}), /Kterou edici/);
  assert.match(await valueView({}), /Kolik stojí/);
  assert.match(await tradesView({ scope:'world', q:'test' }), /Prohledat obchody/);
  const choice = await api('v2/collections/interests', { picked:['books'], lang:'cs' });
  await loadSpaces();
  assert.equal(preferredSpace(), String(choice.first));
  const mismatch = await fetch('/api/v2/collections/interests', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Rarityfolio-Owner':'9999999' }, body:JSON.stringify({picked:['pokemon']}) });
  assert.equal(mismatch.status,409);
  process.env.RARITYFOLIO_PLUS_BETA = '1';
  await assert.rejects(api('v2/collection/premium-interest', {choice:'monthly'}), /member_required/);
  state.user = await api('register', { handle:'RfPilot', password:'pilot-test-fixture-918', terms:true });
  await loadSpaces();
  assert.equal(preferredSpace(), String(choice.first));
  assert.deepEqual((await api('v2/collections/interests')).picked,['books']);
  await assert.rejects(api('login', { handle:'RfPilot', password:'pilot-test-fixture-918', pendingOwner:'9999999' }), /offline_owner_changed/);
  assert.equal((await api('v2/health')).beta,true);
  const trial = await api('v2/collection/storage');
  assert.equal(trial.plan,'trial');
  assert.equal(trial.quota,50*1024*1024);
  assert.match(storagePanel(trial,true), /79 Kč měsíčně/);
  assert.match(storagePanel(trial,true), /690 Kč ročně/);
  globalThis.RarityfolioNative = {};
  assert.doesNotMatch(storagePanel(trial,true), /premium-interest/);
  delete globalThis.RarityfolioNative;
  const {premiumSurvey} = await import('../public/ui.js');
  assert.equal(premiumSurvey(trial,true),'');
  assert.match(premiumSurvey({...trial,used:trial.quota},true), /není dost místa/);
  assert.equal((await api('start',{})).id,state.user.id);
  assert.equal((await api('v2/collection/storage')).trialUntil,trial.trialUntil);
  await assert.rejects(api('v2/admin/premium-interest'),/forbidden/);
  await assert.rejects(api('v2/collection/premium-interest',{choice:'premium'}),/invalid_interest/);
  const {interestSummary} = await import('../server/plans.mjs');
  const choose = (choice) => api('v2/collection/premium-interest',{choice});
  await choose('monthly');
  await choose('monthly');
  assert.equal(interestSummary().monthly,1);
  await choose('yearly');
  assert.equal(interestSummary().yearly,1);
  assert.equal(interestSummary().monthly,0);
  assert.equal((await api('v2/collection/storage')).plan,'trial');
  await choose(null);
  assert.equal(interestSummary().yearly,0);
  run("UPDATE users SET plus_trial_at='2000-01-01' WHERE id=?", state.user.id);
  await api('start',{});
  const free = await api('v2/collection/storage');
  assert.equal(free.plan,'free');
  assert.equal(free.trialEnded,true);
  assert.equal(free.quota,trial.quota);
  assert.deepEqual(free.photo,trial.photo);
  assert.match(premiumSurvey(free,true),/Pokračovat zdarma/);
  await choose('monthly');
  assert.equal((await api('v2/collection/storage')).plan,'free');
  assert.equal(premiumSurvey(await api('v2/collection/storage'),true),'');
  await api('account/delete',{password:'pilot-test-fixture-918'});
  assert.equal(interestSummary().monthly,0);
  process.env.RARITYFOLIO_PLUS_BETA = '0';
});

test('first beta visit starts one week exactly once, without overriding an admin grant', async () => {
  const { beginBeta, storagePlan, setPlan } = await import('../server/plans.mjs');
  const u = Number(run("INSERT INTO users(handle,password) VALUES('TrialFixture','test')").lastInsertRowid);
  process.env.RARITYFOLIO_PLUS_BETA = '0';
  beginBeta(u);
  assert.equal(storagePlan(u).plan,'free');
  process.env.RARITYFOLIO_PLUS_BETA = '1';
  setPlan(u,'premium');
  beginBeta(u);
  assert.equal(one('SELECT source FROM user_plans WHERE user_id=?',u).source,'admin');
  assert.equal(storagePlan(u).quota,5*1024**3);
  setPlan(u,'free');
  const base = storagePlan(u);
  beginBeta(u);
  const trial = storagePlan(u);
  assert.equal(trial.plan,'trial');
  assert.equal(trial.quota,base.quota);
  assert.equal(one('SELECT count(*) n FROM user_plans WHERE user_id=?',u).n,0);
  process.env.RARITYFOLIO_PLUS_BETA = '0';
  assert.equal(storagePlan(u).plan,'free');
  process.env.RARITYFOLIO_PLUS_BETA = '1';
  assert.equal(storagePlan(u).trialUntil,trial.trialUntil);
  assert.deepEqual(trial.photo,base.photo);
  assert.ok(Math.abs(Date.parse(trial.trialUntil) - Date.now() - 7 * 86400000) < 5000);
  run("UPDATE users SET plus_trial_at='2000-01-01' WHERE id=?",u);
  beginBeta(u);
  assert.equal(storagePlan(u).plan,'free');
  setPlan(u,'free');
  beginBeta(u);
  assert.equal(storagePlan(u).plan,'free');
  process.env.RARITYFOLIO_PLUS_BETA = '0';
});

test('outbound links distinguish campaigns from ordinary source attribution', async () => {
  const { outboundLink, saveAffiliateConfig } = await import('../server/affiliate.mjs');
  const shop = 'https://shop.example/card';
  assert.equal(outboundLink(shop).partner, false);
  saveAffiliateConfig({ ebayCampId:'demo', shopParams:{ test:'ref=demo' }, tcgplayerPrefix:'https://affiliate.example/' });
  assert.equal(outboundLink(shop,{shopId:'test'}).partner,true);
  assert.equal(outboundLink('https://www.ebay.com/itm/42').partner,true);
  assert.equal(outboundLink('https://tcgplayer.com/item').partner,true);
  assert.equal(outboundLink(shop).partner,false);
});

test('50 MB is shared from day one: originals, lots, videos and reports fit exactly, another byte waits for Premium', async (t) => {
  const { beginBeta, setPlan, storagePlan } = await import('../server/plans.mjs');
  const { mediaUsage, requireRoom } = await import('../server/storage.mjs');
  const { routes } = await import('../server/v2/routes.mjs');
  const { createLot,deleteLot } = await import('../server/lots.mjs');
  const { saveVideo } = await import('../server/v2/grade-video.mjs');
  process.env.RARITYFOLIO_PLUS_BETA='1';
  t.after(() => {process.env.RARITYFOLIO_PLUS_BETA='0';});
  const u = Number(run("INSERT INTO users(handle,password) VALUES('SpaceFixture','test')").lastInsertRowid);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Albums')",u).lastInsertRowid);
  beginBeta(u);
  const quota=storagePlan(u).quota;
  assert.equal(quota,50*1024*1024);
  const call=(name,b)=>routes.get('POST '+name).fn({u,b});
  const sp=call('collections',{name:'Knihy',preset:'books'}).id;
  const item=call('items',{space:sp,title:'Kniha'}).id;
  const jpg = (n) => Buffer.concat([Buffer.from([255,216,255,218,0,2]),Buffer.alloc(n-8),Buffer.from([255,217])]).toString('base64');
  run("INSERT OR IGNORE INTO variants(id) VALUES('Normal')");
  run("INSERT INTO sets(id,code,name,series,released,source) VALUES('rf-1','RFT','RF Test','RF','2025-01-01','test')");
  run("INSERT INTO cards(id,set_id,number,name,rarity,type,source) VALUES('rf-test','rf-1','1','Test','Rare','Fire','test')");
  run("INSERT INTO printings(id,card_id,variant,edition,lang,source) VALUES('rf-test:N','rf-test','Normal','','en','test')");
  const copy = Number(run("INSERT INTO copies(user_id,printing_id,album_id) VALUES(?,'rf-test:N',?)",u,album).lastInsertRowid);
  const report = Number(run("INSERT INTO grade_reports(user_id,status,standards) VALUES(?,'measured','t')",u).lastInsertRowid);
  run("INSERT INTO grade_photos(report_id,kind,mime,bytes) VALUES(?,'front','image/jpeg',zeroblob(700))",report);
  const clip = Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypisom'),Buffer.alloc(5000,7)]);
  saveVideo(u,{report,data:clip.toString('base64')});
  const lot = createLot({headers:{},socket:{remoteAddress:'127.0.0.1'}},{id:u},{items:[{card_id:'rf-test',qty:1}],photo:jpg(850)});
  const save = n=>call('copy-photo',{id:copy,photo:jpg(n)});
  save(1200);
  assert.deepEqual(mediaUsage(u).breakdown,{personal:0,grading:clip.length+700,lots:850,cards:1200});
  const before=mediaUsage(u);
  assert.equal(before.used,clip.length+700+850+1200);
  // A metadata-only fixture avoids allocating 50 MB on disk.
  run("INSERT INTO item_photos(item_id,role,position,hash,mime,bytes) VALUES(?,'front',0,?,'image/jpeg',?)",item,'c'.repeat(64),quota-before.used);
  assert.equal(mediaUsage(u).used,quota);
  assert.doesNotThrow(()=>requireRoom(u,0));
  assert.throws(()=>requireRoom(u,1),/storage_full/);
  assert.throws(()=>save(1201),/storage_full/);
  assert.throws(()=>saveVideo(u,{report,data:Buffer.concat([clip,Buffer.alloc(1)]).toString('base64')}),/storage_full/);
  assert.equal(mediaUsage(u).used,quota);
  save(1100);
  assert.equal(mediaUsage(u).used,quota-100);
  save(1200);
  setPlan(u,'premium');
  save(1201);
  assert.equal(mediaUsage(u).used,quota+1);
  setPlan(u,'free');
  assert.equal(mediaUsage(u).used,quota+1);
  assert.ok(call('items',{space:sp,title:'Bez fotky'}).id);
  deleteLot(u,lot.slug);
  assert.equal(mediaUsage(u).used,quota+1-850);
});


test('beta smoke check reads public pages only and flags unfinished public documents', async () => {
  const { inspectBeta, betaOrigin } = await import('../scripts/check-beta.mjs');
  const get = session();
  const actual = await inspectBeta('dev', (url) => get(url.slice(betaOrigin.length)));
  assert.ok(actual.issues.some((s)=>s.includes('beta režim')));
  assert.ok(!actual.issues.some((s)=>s.includes('Chybí aplikace')));
  assert.ok(!actual.issues.some((s)=>s.startsWith('/support')));
  const sample = (url) => new Response(url.endsWith('/health') ?
    JSON.stringify({app:'Rarityfolio',release:'test',schema:39,beta:true}) :
    url.endsWith('/index.html') ? '<script src="/app.js"></script>' : '<h1>Help</h1><a href="mailto:promptstudio3000@gmail.com">Help</a>');
  assert.deepEqual((await inspectBeta('test',sample)).issues,[]);
  assert.equal((await inspectBeta('another',sample)).issues.length,1);
  const blank = (url) => url.endsWith('/support') ? new Response('  ') : sample(url);
  assert.match((await inspectBeta('test',blank)).issues.join(' '),/Prázdná/);
  const draft = (url) => url.endsWith('/privacy') ? new Response('<h1>KONCEPT</h1>') : sample(url);
  assert.match((await inspectBeta('test',draft)).issues.join(' '),/koncept/);
});
