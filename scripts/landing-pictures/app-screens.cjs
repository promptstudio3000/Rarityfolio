// real screens of the app for the landing page, one set per language
const {chromium}=require('playwright');const fs=require('fs');const B='http://localhost:4180';
const OUT=process.env.RF_RENDER||'/tmp/rf-render/';const only=process.argv[2]?process.argv[2].split(','):['en','cs','de','es','fr','it','pl','ja'];
const L={
en:["Sail and Shore crown", "Found in a coat pocket at the Sunday flea market.", "Seaside House", "The first set built together, on a rainy Sunday.", "Holidays", "The one that always played on Sunday mornings."],
cs:["Pětikoruna Plachta a břeh", "Nalezená v kapse kabátu na nedělním bleším trhu.", "Dům u moře", "První set, který jsme stavěli spolu, jednu deštivou neděli.", "Prázdniny", "Ta, která hrála každé nedělní ráno."],
de:["Krone Segel und Ufer", "Aus einer Manteltasche vom Sonntagsflohmarkt.", "Haus am Meer", "Das erste Set, das wir zusammen gebaut haben, an einem Regensonntag.", "Ferien", "Die lief jeden Sonntagmorgen."],
es:["Corona Vela y Orilla", "Encontrada en el bolsillo de un abrigo en el rastro del domingo.", "Casa junto al mar", "El primer set que montamos juntos, un domingo de lluvia.", "Vacaciones", "El que sonaba cada domingo por la mañana."],
fr:["Couronne Voile et Rivage", "Trouvée dans une poche de manteau aux puces du dimanche.", "Maison au bord de la mer", "Le premier set construit ensemble, un dimanche de pluie.", "Vacances", "Celui qui passait tous les dimanches matin."],
it:["Corona Vela e Riva", "Trovata nella tasca di un cappotto al mercatino della domenica.", "Casa sul mare", "Il primo set costruito insieme, una domenica di pioggia.", "Vacanze", "Quello che suonava ogni domenica mattina."],
pl:["Korona Żagiel i Brzeg", "Znaleziona w kieszeni płaszcza na niedzielnym pchlim targu.", "Dom nad morzem", "Pierwszy zestaw zbudowany razem, w deszczową niedzielę.", "Wakacje", "Ta, która grała w każdy niedzielny poranek."],
ja:["クラウン銀貨「帆と岸」", "日曜の蚤の市で、コートのポケットから出てきました。", "海辺の家", "雨の日曜日に、初めて一緒に組み立てたセット。", "休暇", "日曜の朝にいつも流れていた一枚。"],
};
const b64=f=>fs.readFileSync(f).toString('base64');
const ph={a:b64(OUT+'photo-a.jpg'),b:b64(OUT+'photo-b.jpg'),l:b64(OUT+'photo-lego.jpg'),v:b64(OUT+'photo-record.jpg')};
(async()=>{const br=await chromium.launch();
const run=async lang=>{const c=await br.newContext({serviceWorkers:'block',viewport:{width:390,height:800},deviceScaleFactor:1.5,locale:lang,colorScheme:'light',isMobile:true,hasTouch:true});const p=await c.newPage();
await p.clock.setFixedTime(new Date('2026-11-23T12:00:00Z'));
await p.route(/assets\.tcgdex|cardcorpus|\/card-image|sv03\.5/,r=>/\.(webp|png|jpg)|image/.test(r.request().url())&&r.request().resourceType()==='image'?r.fulfill({path:'public/assets/cards/sv03.5-199.webp',contentType:'image/webp'}):r.continue());
await p.route(/scryfall|mtg-sta-42|mtg.*\.(webp|jpg|png)/,r=>r.request().resourceType()==='image'?r.fulfill({path:OUT+'t/hi-bolt.png',contentType:'image/png'}):r.continue());
await p.goto(B+'/welcome?lang='+lang);
const post=(u,d)=>p.evaluate(async([u,d])=>{const r=await fetch('/api/'+u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});const j=await r.json();if(!r.ok)throw new Error(u+' '+JSON.stringify(j));return j},[u,d]);
await post('start',{lang});await post('register',{handle:'App'+lang+Date.now().toString(36),password:'pikachu-25',terms:true});
const r=await post('v2/collections/interests',{picked:['pokemon','mtg','coins','lego','music'],lang});const [coins,legos,music]=r.created;const x=L[lang];
await p.evaluate(l=>{localStorage.setItem('pokelandia-lang',l);localStorage.setItem('pokelandia-theme','light')},lang);
const coin=await post('v2/items',{space:coins,title:x[0],year_from:1907,face_value:5,face_unit:lang==='cs'?'K':'cr',origin:null,note:x[1],ident:'identified',est_amount:lang==='cs'?1200:48,est_currency:lang==='cs'?'CZK':lang==='en'?'USD':'EUR',f_diameter:36,f_weight:24});
await post('v2/items/photo',{item:coin.id,role:'front',photo:ph.a,thumb:ph.a});await post('v2/items/photo',{item:coin.id,role:'back',photo:ph.b,thumb:ph.b});
const cs=lang==='cs',cur=cs?'CZK':lang==='en'?'USD':'EUR';
const set=await post('v2/items',{space:legos,title:x[2],year_from:2019,note:x[3],ident:'identified',est_amount:cs?1900:79,est_currency:cur,f_set_number:'70421',f_theme:x[4],f_pieces:186,f_build:cs?'postaveno':'Built',f_box:true,f_complete:true});
await post('v2/items/photo',{item:set.id,role:'front',photo:ph.l,thumb:ph.l});
const lp=await post('v2/items',{space:music,title:'Sunday',year_from:1974,note:x[5],ident:'identified',est_amount:cs?650:27,est_currency:cur,f_format:'LP 12"',f_media_grade:'VG+',f_sleeve_grade:'VG'});
await post('v2/items/photo',{item:lp.id,role:'front',photo:ph.v,thumb:ph.v});
const O='public/assets/landing/';
for(const [n,h] of [['card','#card?id=sv03.5-199'],['magic','#card?id=mtg-sta-42&sp=mtg'],['coin',`#c-item?id=${coin.id}&sp=${coins}`],['lego',`#c-item?id=${set.id}&sp=${legos}`],['record',`#c-item?id=${lp.id}&sp=${music}`]]){
 await p.goto(B+'/app'+h);await p.waitForTimeout(2400);if(n==='card'||n==='magic'){await p.locator(n==='card'?'.own-summary button':'.stepper button').last().click();await p.waitForTimeout(900);await p.reload();await p.waitForTimeout(2400)}await p.evaluate(()=>document.querySelectorAll('#dialog[open]').forEach(d=>d.close()));
 // Bars and editing controls away, so the page itself fits the frame.
 await p.addStyleTag({content:'.topbar,.section-tabs,.tabbar,.bottom-nav,.c-gallery,.c-detail-art>.c-photo-btn,.c-upload,.c-captures,.undo-toast,.toast{display:none!important}'});
 await p.evaluate(sel=>{const y=document.querySelector(sel).getBoundingClientRect().top+scrollY;scrollTo(0,y-18)},n==='card'||n==='magic'?'.card-detail,.v2-card,main h1,h1':'main h1,h1');if(n==='card'||n==='magic')await p.evaluate(()=>scrollBy(0,-80));await p.waitForTimeout(400);
 await p.screenshot({path:`${OUT}app-${n}-${lang}.png`,fullPage:lang===only[0]&&!!process.env.FULL})}
await c.close()};
const q=[...only];await Promise.all([1,2,3].map(async()=>{while(q.length){const l=q.shift();await run(l).catch(e=>console.log(l,e.message.slice(0,300)))}}));await br.close()})();
