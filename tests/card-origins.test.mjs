import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cardOriginsView } from '../public/card-origins.js';

const tmp = mkdtempSync(join(tmpdir(),'rarityfolio-card-origins-'));
process.env.RARITYFOLIO_DB = join(tmp,'test.sqlite');
const {run,db} = await import('../server/db.mjs');
const {cardOrigins} = await import('../server/card-origins.mjs');
after(()=>{db.close();rmSync(tmp,{recursive:true,force:true});});

function set(id,name) {
  run('INSERT INTO sets(id,name,series,code,source) VALUES(?,?,?, ?,?)',id,name,'series',id.toUpperCase(),'https://example.test/set');
}
function card(id,s,n,name) {
  run('INSERT INTO cards(id,set_id,name,number,source) VALUES(?,?,?,?,?)',id,s,name,n,'https://example.test/card');
}
function print(id,c,v,ed='') {
  run('INSERT OR IGNORE INTO variants VALUES(?)',v);
  run('INSERT INTO printings(id,card_id,variant,edition,source) VALUES(?,?,?,?,?)',id,c,v,ed,'https://example.test/print');
}
function product(id,name,details,setId) {
  run('INSERT INTO products(id,name,kind,set_id,source,details) VALUES(?,?,?,?,?,?)',id,name,'Booster Pack',setId,'https://example.test/box/'+id,JSON.stringify(details));
}
set('me06','Delta Reign');set('mep','Mega Evolution Black Star Promos');set('sv03.5','151');set('30th','30th Celebration');set('30th-c','30th Classic Collection');
card('me06-026','me06','026','Kyogre');card('mep-117','mep','117','Kyogre');card('mep-no-match','mep','777','Unconfirmed');card('sv03.5-001','sv03.5','001','Bulbasaur');card('30th-c-001','30th-c','001','Charizard');
print('me06-026:Holo:','me06-026','Holo');print('mep-117:Holo:','mep-117','Holo');print('sv03.5-001:Normal:','sv03.5-001','Normal');print('special-stamp','sv03.5-001','GameStop stamped','store');
product('dlr','Delta Reign Booster Pack',{packs:[{set_id:'me06',count:1}]},'me06');
product('151','151 Booster Pack',{packs:[{set_id:'sv03.5',count:1}]},'sv03.5');
product('etb','Delta Reign ETB',{packs:[{set_id:'me06',count:9}],guaranteed:[{card_id:'mep-117',printing_id:'mep-117:Holo:',variant:'Holo',edition:'',source:'https://example.test/promo'}]},'me06');
product('wrong','Mystery pack',{pool_sets:['me06','mep','30th-c'],guaranteed:[{name:'Kyogre'},{card_id:'mep-117',printing_id:'me06-026:Holo:',variant:'Holo',edition:''}]},'me06');
product('annual','30th Celebration pack',{packs:[{set_id:'30th',count:1}]},'30th');
product('classic','Classic premium pack',{packs:[{set_id:'30th-c',count:1}]},'30th');

test('edition boosters, confirmed fixed items and card-level event evidence remain separate',()=>{
  const regular=cardOrigins('me06-026');
  assert.deepEqual(regular.entries.filter(x=>x.kind==='possible').map(x=>x.product_id).sort(),['dlr','etb']);
  const event=regular.entries.find(x=>x.kind==='distribution' && x.source.includes('pokemon.com'));
  assert.ok(event);assert.deepEqual(event.printing_ids,[]);assert.match(event.detail.en,/stamped/);
  assert.ok(regular.entries.every(e=>e.product_id!=='wrong' && e.kind!=='guaranteed'));
  const promo=cardOrigins('mep-117');
  assert.ok(promo.entries.some(e=>e.kind==='guaranteed' && e.product_id==='etb' && e.printing_ids.includes('mep-117:Holo:')));
  assert.ok(promo.entries.every(e=>e.product_id!=='wrong' && e.kind!=='possible'));
});

test('a different finish or anniversary pack cannot inherit an original-print claim',()=>{
  const x=cardOrigins('sv03.5-001');
  assert.deepEqual(x.entries.find(e=>e.kind==='possible').printing_ids,['sv03.5-001:Normal:']);
  const special=cardOriginsView(x,'en','special-stamp');
  assert.match(special,/GameStop/);assert.doesNotMatch(special,/151 Booster Pack/);
  const unconfirmed=cardOriginsView(cardOrigins('me06-026'),'en','nonexistent');
  assert.match(unconfirmed,/without specifying/);
  const classic=cardOrigins('30th-c-001');
  assert.deepEqual(classic.entries.filter(x=>x.kind==='possible').map(e=>e.product_id),['classic']);
});

test('unknown promo has targeted lookups; markup and external links are safe',()=>{
  const missing=cardOrigins('mep-no-match');
  assert.deepEqual(missing.entries,[]);
  assert.ok(missing.lookup.some(x=>decodeURIComponent(x.url).includes('777')));
  assert.match(cardOriginsView(missing,'cs'),/chybí doklad/);
  const sample={printings:[],entries:[{kind:'guaranteed',printing_ids:[],product_name:'<img onerror=x>',source:'javascript:alert(1)',detail:{en:'<script>x</script>'},evidence:[]}],lookup:[]};
  const result=cardOriginsView(sample,'en');
  assert.doesNotMatch(result,/<script|<img|javascript:/);assert.match(result,/&lt;img/);
});
