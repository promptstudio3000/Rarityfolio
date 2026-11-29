import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { all, one } from './db.mjs';

const rules = JSON.parse(gunzipSync(readFileSync(new URL('../data/card-origin-rules.json.gz', import.meta.url))));
const promoFile = new URL('../data/origin-promos.json', import.meta.url);
const supplemental = existsSync(promoFile) ? JSON.parse(readFileSync(promoFile, 'utf8')) : [];
const byCard = new Map();
for (const row of [...(rules.events || []), ...supplemental]) {
  if (!byCard.has(row.card_id)) byCard.set(row.card_id, []);
  byCard.get(row.card_id).push(row);
}

const distribution = new Map([
  ['Battle Academy', ['Battle Academy', 'Tento tisk patří do balíčku Battle Academy.', 'This printing is catalogued as a Battle Academy deck card.']],
  ['Holiday Calendar', ['Pokémon TCG Holiday Calendar', 'Tento tisk je doložen u vánočního kalendáře Pokémon TCG.', 'This printing is catalogued as a Pokémon TCG Holiday Calendar release.']],
  ['Trick or Trade', ['Trick or Trade BOOster Bundle', 'Tento tisk patří do distribuce Trick or Trade BOOster Bundle.', 'This printing is catalogued for Trick or Trade BOOster Bundle distribution.']],
  ['Prize Pack', ['Play! Pokémon Prize Pack', 'Tato varianta se distribuovala v Play! Pokémon Prize Packu.', 'This printing was distributed through Play! Pokémon Prize Packs.']],
  ['Prerelease', ['Prerelease', 'Tento promo tisk byl vydán pro prerelease edice.', 'This promo printing was issued for the expansion’s prerelease.']],
  ['Prerelease Staff', ['Prerelease Staff', 'Tento promo tisk byl určen pro personál prerelease.', 'This promo printing was issued for prerelease staff.']],
  ['GameStop stamped', ['GameStop', 'Katalog dokládá propagační tisk s razítkem GameStop.', 'The catalogue identifies a GameStop-stamped promotional printing.']],
  ['EB Games stamped', ['EB Games', 'Katalog dokládá propagační tisk s razítkem EB Games.', 'The catalogue identifies an EB Games-stamped promotional printing.']],
  ['7-Eleven stamped', ['7-Eleven', 'Katalog dokládá propagační tisk s razítkem 7-Eleven.', 'The catalogue identifies a 7-Eleven-stamped promotional printing.']],
]);

const kindTitles = {
  possible: {cs:'Možný obsah', en:'Possible pull'},
  guaranteed: {cs:'Garantovaná karta', en:'Guaranteed card'},
  distribution: {cs:'Speciální distribuce', en:'Special distribution'},
};
function safeSource(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch { return ''; }
}
const words = value => String(value).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const productKey = value => words(value).replace(/ exclusive(?= |$)/g,'').replace(/elite trainer box pokemon center(?= |$)/,'pokemon center elite trainer box');
const lookupLink = (key, cs, en, url) => ({key, label:{cs,en}, url});
function lookupLinks(card) {
  const query = [card.name,card.number,card.set_name].join(' ');
  return [
    lookupLink('catalog','Katalogový záznam karty','Card catalogue record',safeSource(card.source)),
    lookupLink('market','Vyhledat kartu na TCGplayer','Look up the card on TCGplayer','https://www.tcgplayer.com/search/pokemon/product?q='+encodeURIComponent(query)),
    lookupLink('search','Dohledat distribuci u Pokémon','Search Pokémon release information','https://www.google.com/search?q='+encodeURIComponent('site:pokemon.com "'+card.name+'" "'+card.set_name+'" '+card.code+' '+card.number)),
  ].filter(x=>x.url);
}

// Product data can change independently of the catalogue, so evaluate the current sealed records.
export function cardOrigins(cardId) {
  const card = one('SELECT c.*,s.name AS set_name,s.code FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.id=?',cardId);
  if (!card) return {entries:[],printings:[],lookup:[]};
  const printings = all("SELECT id,variant,edition,source FROM printings WHERE card_id=? AND lang='en' ORDER BY variant,edition",cardId);
  const printById = new Map(printings.map(p=>[p.id,p]));
  const products = all('SELECT id,name,kind,image,source,details FROM products ORDER BY CASE WHEN kind = ? THEN 0 ELSE 1 END,name','Booster Pack');
  const productsByName = new Map();
  for (const p of products) {
    const k=productKey(p.name);
    if (!productsByName.has(k)) productsByName.set(k,[]);
    productsByName.get(k).push(p);
  }
  const entries=[];
  const unique=new Map();
  const add = (kind,ids,name,source,detail,product=null,evidence=[])=>{
    if (!kindTitles[kind] || !name || !safeSource(source)) return;
    const exact=[...new Set(ids)].filter(id=>printById.has(id)).sort();
    if (ids.length && !exact.length) return;
    const key = JSON.stringify([kind,product?.id || productKey(name),exact]);
    const links = [...new Set(evidence.map(safeSource).filter(x=>x && x!==safeSource(source)))];
    const prev = unique.get(key);
    if (prev) {
      prev.evidence=[...new Set([...prev.evidence,...links,...(prev.source===safeSource(source)?[]:[safeSource(source)])])];
      return;
    }
    const row={kind,printing_ids:exact,product_id:product?.id || null,product_image:product?.image?.startsWith('/assets/') ? product.image : null,product_name:name,title:kindTitles[kind],detail,source:safeSource(source),evidence:links};
    unique.set(key,row);entries.push(row);
  };
  const pool=rules.pools[cardId];
  for (const p of products) {
    const details=JSON.parse(p.details);
    const matches=(details.packs || []).filter(pack=>pool && pack.set_id===pool.pack_set && Number.isSafeInteger(pack.count) && pack.count>0);
    if (matches.length) {
      const ids=Object.keys(pool.printings || {}).filter(id=>printById.has(id));
      const count=matches.reduce((sum,pack)=>sum+pack.count,0);
      const setName=one('SELECT name FROM sets WHERE id=?',pool.pack_set)?.name || card.set_name;
      const detail={cs:`${count} × booster ${setName}.`,en:`${count} × ${setName} booster pack.`};
      const printSources=ids.map(id=>rules.sources[pool.printings[id]]);
      add('possible',ids,p.name,p.source,detail,p,[rules.sources[pool.source],rules.sources[pool.set_source],...printSources]);
    }
    for (const item of details.guaranteed || []) {
      if (item.card_id!==cardId) continue;
      const ids = item.printing_id ? [item.printing_id] : item.variant && typeof item.edition==='string'
        ? printings.filter(x=>x.variant===item.variant && x.edition===item.edition).map(x=>x.id) : [];
      if (item.variant && !ids.length) continue;
      add('guaranteed',ids,p.name,p.source,{cs:'Karta je uvedena v pevném obsahu tohoto balení.',en:'The card is included in the fixed contents of this product.'},p,[item.source]);
    }
  }
  for (const r of byCard.get(cardId) || []) {
    const candidates=productsByName.get(productKey(r.product_name)) || [];
    const product=r.product_id ? products.find(p=>p.id===r.product_id) : candidates.length===1 ? candidates[0] : null;
    add(r.kind,Array.isArray(r.printing_ids)?r.printing_ids:[],r.product_name,r.source,{cs:r.detail_cs,en:r.detail_en},product,r.evidence || []);
  }
  for (const p of printings) {
    const item=distribution.get(p.variant);
    if (!item || entries.some(e=>e.kind!=='possible' && e.printing_ids.includes(p.id))) continue;
    const [label,cs,en]=item;
    add('distribution',[p.id],label,p.source,{cs,en});
  }
  return {entries,printings:printings.map(({id,variant,edition})=>({id,variant,edition})),lookup:lookupLinks(card)};
}
