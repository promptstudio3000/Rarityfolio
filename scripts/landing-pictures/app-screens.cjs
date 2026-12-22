// real screens of the app for the landing page, one set per language
const {chromium}=require('playwright');const fs=require('fs');const B='http://localhost:4180';
const OUT=process.env.RF_RENDER||'/tmp/rf-render/';const only=process.argv[2]?process.argv[2].split(','):['en','cs','de','es','fr','it','pl','ja'];
const L={
en:['Sail and Shore crown','Found in a coat pocket at the Sunday flea market.','Tin robot','Still walks. Grandpa got it for his tenth birthday.','Flea market','wind-up'],
cs:['Pětikoruna Plachta a břeh','Nalezená v kapse kabátu na nedělním bleším trhu.','Plechový robot','Pořád chodí. Děda ho dostal k desátým narozeninám.','Bleší trh','na klíček'],
de:['Krone Segel und Ufer','Aus einer Manteltasche vom Sonntagsflohmarkt.','Blechroboter','Läuft immer noch. Opa bekam ihn zum zehnten Geburtstag.','Flohmarkt','zum Aufziehen'],
es:['Corona Vela y Orilla','Encontrada en el bolsillo de un abrigo en el rastro del domingo.','Robot de hojalata','Todavía anda. Al abuelo se lo regalaron al cumplir diez años.','Rastro','de cuerda'],
fr:['Couronne Voile et Rivage','Trouvée dans une poche de manteau aux puces du dimanche.','Robot en tôle','Il marche encore. Papi l’a reçu pour ses dix ans.','Puces','à remonter'],
it:['Corona Vela e Riva','Trovata nella tasca di un cappotto al mercatino della domenica.','Robot di latta','Cammina ancora. Il nonno lo ricevette per i dieci anni.','Mercatino','a molla'],
pl:['Korona Żagiel i Brzeg','Znaleziona w kieszeni płaszcza na niedzielnym pchlim targu.','Blaszany robot','Nadal chodzi. Dziadek dostał go na dziesiąte urodziny.','Pchli targ','na kluczyk'],
ja:['クラウン銀貨「帆と岸」','日曜の蚤の市で、コートのポケットから出てきました。','ブリキのロボット','今も歩きます。祖父が10歳の誕生日にもらったもの。','蚤の市','ぜんまい'],
};
const b64=f=>fs.readFileSync(f).toString('base64');
const frames=[...Array(24)].map((_,i)=>b64(`public/assets/landing/spin-${String(i).padStart(2,'0')}.webp`));
const ph={a:b64(OUT+'photo-a.jpg'),b:b64(OUT+'photo-b.jpg'),r:b64(OUT+'photo-r.jpg')};
(async()=>{const br=await chromium.launch();
const run=async lang=>{const c=await br.newContext({serviceWorkers:'block',viewport:{width:390,height:800},deviceScaleFactor:1.5,locale:lang,colorScheme:'light',isMobile:true,hasTouch:true});const p=await c.newPage();
await p.clock.setFixedTime(new Date('2026-11-23T12:00:00Z'));
await p.route(/assets\.tcgdex|cardcorpus|\/card-image|sv03\.5/,r=>/\.(webp|png|jpg)|image/.test(r.request().url())&&r.request().resourceType()==='image'?r.fulfill({path:'public/assets/cards/sv03.5-199.webp',contentType:'image/webp'}):r.continue());
await p.goto(B+'/welcome?lang='+lang);
const post=(u,d)=>p.evaluate(async([u,d])=>{const r=await fetch('/api/'+u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});const j=await r.json();if(!r.ok)throw new Error(u+' '+JSON.stringify(j));return j},[u,d]);
await post('start',{lang});await post('register',{handle:'App'+lang+Date.now().toString(36),password:'pikachu-25',terms:true});
const r=await post('v2/collections/interests',{picked:['pokemon','coins','figures'],lang});const [coins,figs]=r.created;const x=L[lang];
await p.evaluate(l=>{localStorage.setItem('pokelandia-lang',l);localStorage.setItem('pokelandia-theme','light')},lang);
const coin=await post('v2/items',{space:coins,title:x[0],year_from:1907,face_value:5,face_unit:lang==='cs'?'K':'cr',origin:null,note:x[1],ident:'identified',est_amount:lang==='cs'?1200:48,est_currency:lang==='cs'?'CZK':lang==='en'?'USD':'EUR',f_diameter:36,f_weight:24});
await post('v2/items/photo',{item:coin.id,role:'front',photo:ph.a,thumb:ph.a});await post('v2/items/photo',{item:coin.id,role:'back',photo:ph.b,thumb:ph.b});
const bot=await post('v2/items',{space:figs,title:x[2],year_from:1962,location:null,note:x[3],ident:'identified',est_amount:lang==='cs'?3500:140,est_currency:lang==='cs'?'CZK':lang==='en'?'USD':'EUR',f_height:19,tags:x[5]});
await post('v2/items/photo',{item:bot.id,role:'front',photo:ph.r,thumb:ph.r});
const cap=await post('v2/items/capture-local-start',{item:bot.id,mode:'spin'});for(let i=0;i<24;i++)await post('v2/items/capture-local-frame',{capture:cap.capture,position:i,image:frames[i]});
const O='public/assets/landing/';
for(const [n,h] of [['card','#card?id=sv03.5-199'],['coin',`#c-item?id=${coin.id}&sp=${coins}`],['robot',`#c-item?id=${bot.id}&sp=${figs}`]]){
 await p.goto(B+'/app'+h);await p.waitForTimeout(2400);if(n==='card'){await p.locator('.own-summary button').last().click();await p.waitForTimeout(900);await p.reload();await p.waitForTimeout(2400)}await p.evaluate(()=>document.querySelectorAll('#dialog[open]').forEach(d=>d.close()));
 // Bars and editing controls away, so the page itself fits the frame.
 await p.addStyleTag({content:'.topbar,.section-tabs,.tabbar,.bottom-nav,.c-gallery,.c-detail-art>.c-photo-btn,.c-upload,.c-captures,.undo-toast,.toast{display:none!important}'});
 await p.evaluate(sel=>{const y=document.querySelector(sel).getBoundingClientRect().top+scrollY;scrollTo(0,y-18)},n==='card'?'.card-detail,.v2-card,main h1,h1':'main h1,h1');if(n==='card')await p.evaluate(()=>scrollBy(0,-80));await p.waitForTimeout(400);
 await p.screenshot({path:`${OUT}app-${n}-${lang}.png`,fullPage:lang===only[0]&&!!process.env.FULL})}
await c.close()};
const q=[...only];await Promise.all([1,2,3].map(async()=>{while(q.length){const l=q.shift();await run(l).catch(e=>console.log(l,e.message.slice(0,300)))}}));await br.close()})();
