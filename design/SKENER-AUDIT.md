# Audit skeneru a navazujících obrazovek

25. 11. 2026. Stav stromu: skenerové soubory odpovídají sestavenému release `20261124-2024` (shell-41);
`camera.js`, `sw.js` (shell-44) a grading soubory se od té doby měnily lokálně. Nic z tohoto auditu není
implementováno – je to seznam nálezů, měření a návrh pořadí prací.

## 1. Co je nejdůležitější

1. **Live view blokuje hlavní vlákno.** Detektor běží synchronně v hlavním vlákně: 91 ms na snímek na
   M1 Pro, na středním Androidu odhadem 200–300 ms. Smyčka si nechává jen 40 ms pauzu, takže telefon
   většinu času nereaguje na dotyk a štítky jdou za obrazem. To je nejspíš hlavní zdroj „glitchů“ (L1).
2. **Výřezy pro poznávání se berou z jiného snímku, než ze kterého jsou rohy.** Při pohybu telefonu je
   výřez posunutý a první pokus dopadne špatně. Pojistka proti rozmazání je navíc mrtvá a „Nepoznáno“
   se samo znovu nezkusí (L2, L3, L7).
3. **Stopa karty se po krátkém ztracení může zaseknout navždy** (příznak `busy` se zkopíruje do paměti
   ztracených stop). Karta pak zůstane s otazníkem, i když panel hlásí „jistá“ (L4).
4. **Číslo karty nejde z dálky přečíst kvůli rozlišení, ne kvůli modelu.** Čtečka potřebuje kartu širokou
   aspoň ~360 px. V 1080p to znamená jednu kartu z 20 cm; stůl s více kartami je hluboko pod prahem.
   Hromada navíc fotku vždy zmenší na 1600 px (K2, K3, H2).
5. **Výběr čočky závisí na angličtině.** iOS názvy kamer překládá, takže na českém iPhonu se logika
   „triple / ultra wide“ vůbec neuplatní; na anglickém se vybere ultraširoká kamera i pro stůl (K1, K2).
6. **Scan služba jde shodit jedním požadavkem hosta.** PNG o 12 kB s rozměrem 10 000 × 10 000 px zabere
   510 MB paměti (S1).
7. **Rychlé přidání přidává špatný tisk.** Bere „Normal“, jinak první v pořadí: u 98 karet je to
   Prerelease, u 929 Holo (L9).

Testy: 252/252 prošlo (spuštěno 24. 11. ve 23:38 nad tímto stromem).

## 2. Jak audit vznikl a co pokrývá

- Přečteno celé: `public/camera.js`, `scan-detect.js`, `scan-flow.js`, `live-scan.js`, `pack.js`,
  `server/scan-match.mjs`, `deploy/scan-service/server.py`, `cc_onnx.py`, `cc_decide.py`, `public/sw.js`.
- Přečteny rozhodující části: `public/app.js` (render, akce, formuláře), `lot-scan.js` (analýza, focení,
  přidání), `v2-grade-capture.js`, `server/scan-ai.mjs` (`photoOf`, limity), `server/main.mjs`,
  `server/lots.mjs` (veřejná stránka, fotka).
- Měření a reprodukce běžely v Node/Pythonu mimo projekt (viz kap. 4). Na skutečném telefonu neběželo nic.
- Sloupec **Jak ověřeno**: *repro* = chyba reprodukována skriptem nebo změřena; *kód* = dohledáno čtením
  celé cesty; *riziko* = závisí na chování zařízení, je třeba ověřit na telefonu.
- **Nepokryto:** průvodce gradingem jako celek (`v2-grade-wizard.js`, editor centrování, video, dávky),
  vykreslování pracovní plochy Hromady, `v2-copies.js`, prompty `scan-ai.mjs`, CSS skeneru na malých
  displejích. Grading soubory navíc v době auditu upravovala jiná session.

## 3. Nálezy

### 3.1 Live view (`public/live-scan.js`, `public/scan-detect.js`)

| ID | Závažnost | Jak ověřeno | Co se děje | Oprava |
|---|---|---|---|---|
| L1 | vysoká | repro (měření) | Inference běží v hlavním vlákně (`scan-detect.js:33-42`, `:147`), časovač během ní nevystřelí. Smyčka čeká `max(40, 110 − doba)` ms (`live-scan.js:198-199`). | Detektor do Web Workeru, snímky přes `requestVideoFrameCallback` + `createImageBitmap` (návrh N1). |
| L2 | vysoká | kód | `quickPass()` bere nový snímek v plném rozlišení (`:428`), ale rohy pocházejí z dřívější detekce a jsou vyhlazené 0,35/0,65 (`:370`). Zpoždění = doba inference + vyhlazení; na cestě `/api/scan-frame` i síť. Spouštěč `still >= 1 \|\| hits >= 2` (`:415`) klid nevyžaduje. | Jeden snímek na detekci; výřez z téhož snímku a z nevyhlazených rohů. |
| L3 | střední | repro | Pojistka proti rozmazání (`:439`) nefunguje dvakrát: `undefined < 1` je `false`, takže první záběr stopy se nikdy nepřeskočí; a práh 14 je mimo o dva řády (ostrý výřez 5 500–9 300, pohybová neostrost 33 px 530–1 120, pod 14 až plošné rozmazání 17–25 px). | `(tr.blurSkips \|\| 0)`; práh relativní k nejlepšímu snímku stopy, nebo vybírat nejostřejší z okna (N4). |
| L4 | vysoká | kód | Stopa nespatřená 1,4 s se do `r.recent` ukládá jako mělká kopie (`:393`). Běží-li zrovna požadavek, kopie nese `busy: true`; `finally` ho vynuluje jen na původním objektu. Po návratu karty (`:386-390`) má stopa `busy` navždy a `schedule()` ji už nikdy nevezme. Výsledek požadavku se zapíše do osiřelého objektu: panel „jistá“, štítek „?“. | Do `recent` přesouvat tentýž objekt, ne kopii; při obnově vynulovat `busy`, `numCrop`. |
| L5 | střední | repro | `uid` stop začíná v každém `startLive()` od 1 (`:130`), relace „Co vidím“ přežívá. Kolize: řádek „jistá“ spadne na „asi“, nebo řádek z dřívějšího běhu zmizí (`note()`, `:734-749`). | Čítač `uid` na úrovni modulu. |
| L6 | střední | repro | Rohy se vyhlazují index po indexu (`:370`), ale pořadí není stálé. Záložní hranový detektor ho mění v 18–27 ze 40 snímků; plocha vyhlazeného obrysu padá na 10 % skutečné. QuadDet řadí rohy podle polohy v obraze, takže u karty natočené ~45° pořadí přeskakuje a občas vrátí dva rohy v jednom bodě (`scan-detect.js:90-106`). | Před vyhlazením zvolit cyklický posun s nejmenší vzdáleností; zahazovat obrysy se splývajícími rohy; každý rohový vrchol přiřadit jen jednou. |
| L7 | střední | kód | Stav „Nepoznáno“ se sám nikdy znovu nezkusí. Špatné „asi“ se opraví jen při zvětšení karty 1,35× a nejvýš třikrát (`:401-405`, `:506-510`). | Opakovat, když je snímek ostřejší a v klidu, nebo po čase; hlasovat z více snímků (N4, N11). |
| L8 | střední | kód | `api()` nemá timeout ani `AbortSignal` (`ui.js:200`). Zaseknutý požadavek nechá `r.quick` / `r.full` nad nulou a další poznávání se nespustí (`:411`, `:419`). | Timeout v `api()` (8 s výřezy, 12 s číslo), zrušení při `stopLive()`. |
| L9 | střední | repro (data) | Rychlé přidání i „Přidat chybějící“ volí tisk `/normal/`, jinak první (`:610`, `:642`). U 4 717 karet existuje Normal vedle Reverse/Holo. U 1 155 karet bez Normal je první tisk 929× Holo, 98× Prerelease, 90× Reverse, 27× Stamped. Bez „Vrátit“. | Jeden tisk → přidat; víc tisků → výběr ze dvou tří čipů. Hromadně přidávat jen karty s jedním tiskem, ostatní do fronty k potvrzení. Toast s „Vrátit“. |
| L10 | nízká | kód | Po chybě 503 se člen na 20 s přepne na placené AI poznávání každé nové stopy, dvě souběžně (`:406-410`, `:465-468`). Nastává při každém restartu scan služby, tedy při každém nasazení. | Přepínat až po dvou chybách 5xx za sebou; AI v live jen s tvrdým limitem. |
| L11 | nízká | kód | Chybí-li v odpovědi výsledek pro výřez, stopa zůstane ve stavu „Poznávám…“ (`:463`, `:504`). | Chybějící výsledek brát jako pokus k opakování. |
| L12 | nízká | kód | `render()` přepisuje SVG přes `innerHTML`, pro každý štítek čte `offsetWidth` mezi zápisy stylů a hledá ho v DOM; `summary()` přepisuje `#live-bar` každou iteraci, i když je `aria-live` (`:870-937`, `:956-987`). | Držet odkazy na prvky, měnit jen `transform`, text přepisovat při změně. |
| L13 | nízká | kód | Ladicí `globalThis.__liveRun` / `__liveSession` (`:145-146`); mapy `cards` a `session` rostou bez omezení. | Odstranit, omezit velikost. |
| L14 | střední | repro (měření) | Vstup 640 px spolehlivě najde jen karty větší než ~22 % delší strany záběru (kap. 4.2). Model je navržený pro 1280 px. | Občasný průchod na 960 px nebo dlaždice, až poběží ve workeru (N3). |
| L15 | střední | riziko | Rychlý průchod dává „jistá“ i bez čísla, když karta nemá dvojče, náskok je ≥ 0,08 a podobnost ≥ 0,86 (`scan-match.mjs:148`, `cc_onnx.py:318`). `LIVE-SKENER.md` říká opak a „Přidat chybějící“ pak takové karty přidá hromadně. Míru chyb této cesty nikdo neměřil (v malém vzorku 0 ze 7). | Hromadně přidávat jen karty s potvrzeným číslem; změřit na větší sadě, než se pravidlu začne věřit. |

### 3.2 Jedna karta (`scan-flow.js`, `camera.js`, `pack.js`, `app.js`)

| ID | Závažnost | Jak ověřeno | Co se děje | Oprava |
|---|---|---|---|---|
| J1 | střední | kód | Během rozpoznávání je tlačítko závěrky znovu povolené jako „Skenovat znovu“ (`camera.js:372`). Klepnutí vrátí kameru (`:406`), ale běžící `runScan()` nezruší. Za pár sekund aplikace skočí na výsledek opuštěné fotky. | `cancelScan()` ve `scan-flow.js` (zvýší revizi, zruší požadavky), volat z `resumeCamera()`. |
| J2 | střední | kód | Výjimka ve skenu (např. 429 nebo 500 z `/api/identify`, `scan-flow.js:220-228`) skončí jen toastem (`app.js:1404-1408`). Text „Čtu číslo…“, spinner a skenovací linka zůstanou. | `try/finally` v `runScan()`: uklidit stav, nabídnout ruční hledání. |
| J3 | střední | kód | Totéž co L8: bez timeoutu spinner bez konce. Opuštěný sken dál běží na serveru a AI volání se počítá do limitu 120 za 10 minut. | Timeout a zrušení v `api()`. |
| J4 | nízká | kód | `workerPromise \|\|= …` (`scan-flow.js:78-92`) si zapamatuje i zamítnutý slib. Po jednom nepovedeném načtení OCR nefunguje do obnovení stránky. | Při chybě `workerPromise = null`. |
| J5 | střední | riziko (1 případ v měření) | Jednokartová cesta bere rozhodnutí „auto / picture“ jako jisté bez ohledu na velikost karty a bez potvrzení číslem; stačí náskok 0,05 (`scan-match.mjs:116-123`). Cesta s číslem to nedovolí (`:186`, `:232`), live výřezy chtějí aspoň náskok 0,08 a podobnost 0,86 (`:148`). Na zmenšených fotkách: při šířce karty 160 px jedno špatné „jisté“ ze 7. Týká se nahraných fotek s malou kartou. | „Jistá“ jen s potvrzeným číslem, nebo při šířce karty nad ~300 px a zřetelném náskoku. |
| J6 | nízká | kód | Adresa nahrané fotky z `URL.createObjectURL` se neuvolní (`dataset.own` nastaví jen focení, `camera.js:387`). Po chybě se nevynuluje `el.value`, takže stejný soubor nejde vybrat znovu (`app.js:1438-1448`). | Uvolnit adresu, `el.value = ''` do `finally`. |

### 3.3 Kamera (`public/camera.js`)

| ID | Závažnost | Jak ověřeno | Co se děje | Oprava |
|---|---|---|---|---|
| K1 | vysoká | zdroje | Výběr čočky hledá anglická slova v `label` (`:123`, `:156-176`). iOS názvy kamer překládá do jazyka systému; komerční skenery to řeší seznamem překladů a jeden z nich v 12/2025 opravoval špatnou kameru na francouzském iPhonu. Přesné české názvy jsem nedohledal. | Rozhodovat podle `getCapabilities().focusDistance.min` (WebKit ho vystavuje), `facingMode` a pořadí kamer; vypsat `label` na českém iPhonu. |
| K2 | vysoká | výpočet + měření | Na iPhonu Pro s anglickým systémem se pro každý režim vybere ultraširoká kamera (`:156-165`). U stolu to znamená poloviční šířku karty v pixelech. | Podle režimu: Live a Hromada hlavní kamera; jedna karta hlavní kamera z ~20 cm, makro jen ručně nebo když se nedaří zaostřit (N6). |
| K3 | střední | měření | Všechny režimy žádají 1920 × 1080 (`:251`). Číslo zabírá 1,5–2,5 % výšky karty; v 1080p je čitelné jen u jedné karty zblízka (kap. 4.3). | Žádat 3840 × 2160, detekci nechat na 640 px; skutečně dodané rozlišení ověřit na zařízení (N5). |
| K4 | nízká | kód | Pozastavený stream se drží 120 s (`:41`): indikátor kamery svítí, baterie. Je to kompromis kvůli opakovaným dotazům Safari. | Zvážit 30–45 s. |
| K5 | nízká | kód | Nepoužívá se Wake Lock, displej při skenování zhasíná. | `navigator.wakeLock` při běžící kameře (v nainstalované PWA na iOS až od 18.4). |

### 3.4 Server (`server/scan-match.mjs`, `deploy/scan-service`)

| ID | Závažnost | Jak ověřeno | Co se děje | Oprava |
|---|---|---|---|---|
| S1 | vysoká | repro | `photoOf()` kontroluje jen velikost a první bajty (`scan-ai.mjs:92-101`). PNG 12 kB s 10 000 × 10 000 px projde a Pillow ho rozbalí jen s varováním: paměť 29 → 510 MB. Dekóduje se před zámkem (`server.py:76`, `:87`), souběžné požadavky se sčítají. Dostupné hostům přes `/api/scan-match` a `/api/scan-frame`. | V Node přečíst rozměry z hlavičky obrázku a odmítnout nad ~16 Mpx; v Pythonu `Image.MAX_IMAGE_PIXELS` a varování jako chybu; `MemoryMax` v systemd. |
| S2 | střední | repro | Vlákna čekají na zámek bez omezení. Když Node po 30 s požadavek vzdá, Python ho stejně spočítá (v repru klient skončil v 0,58 s, model pro něj běžel od 1,57 do 3,08 s). Při zátěži se tak pálí CPU na odpovědi, které nikdo nečte (`server.py:107-129`). | Hlavička s termínem a kontrola po získání zámku; fronta nejvýš ~4 požadavky, jinak hned 503. |
| S3 | střední | repro (měření) | Čtení čísla je nejdražší krok: 108 výřezů trvá 1,4–2,3 s, plná mřížka 180 výřezů 2,5–3,6 s. | Dvoustupňové čtení a kvantizace (N9). |
| S4 | nízká | kód | `call()` převádí každou chybu služby na 503 `scan_model_unavailable`, i 400 a 413 (`scan-match.mjs:47-61`). Klient pak vypne model na 20 s (L10). | Zachovat 4xx, 503 jen pro nedostupnost a timeout. |
| S5 | nízká | kód | Aktivace release restartuje scan službu (výpadek několik sekund). Index `catalog-cc.npz` se při změně katalogu přepočítává ručně; nové karty v něm jinak chybí. | Kontrola shody indexu s katalogem při startu služby. |

### 3.5 Hromada (`public/lot-scan.js`)

| ID | Závažnost | Jak ověřeno | Co se děje | Oprava |
|---|---|---|---|---|
| H1 | vysoká | kód + měření | Fotka stolu se hledá detektorem na 640 px (`:325-328`). Lepší serverový detektor (1280 px) se zkusí, jen když lokální nenajde vůbec nic (`:330`). U karet o 12–16 % záběru najde 640 px jen 42–84 % karet. | U fotek detekovat rovnou na 1280 px (server, nebo lokálně – jednorázově ~0,5 s). |
| H2 | vysoká | kód + měření | Nahraná fotka i snímek z videa se zmenší na nejvýš 1600 px (`:978`, `:1158-1163`) a výřezy 640 × 890 se berou z ní (`:402-404`). Na stole s 20 kartami má karta ~200 px, číslo je nečitelné. | Detekci dělat na zmenšenině, výřezy z originálu v plném rozlišení. |
| H3 | střední | kód | Číslo se potvrzuje jen u prvních 12 nejistých karet, po jedné (`:442`). | Dávkové `/read-number`, bez stropu. |
| H4 | střední | kód | Tisk je první v pořadí, i pro přidání do portfolia (`:370`, `:469`, `:1254-1257`). | Stejně jako L9. |
| H5 | nízká | kód | Chyby při hromadném přidání se zahodí (`:1259-1262`); uživatel neví, které karty chybí. | Vypsat nepřidané. |

### 3.6 Po skenu a service worker (`app.js`, `sw.js`)

| ID | Závažnost | Jak ověřeno | Co se děje | Oprava |
|---|---|---|---|---|
| P1 | střední | kód | Přidání kusu s fotkou nebo původem: `v2/copy` nemá idempotentní klíč a chyba se zahodí (`app.js:1274-1278`). Když server kus vytvořil a odpověď se ztratila, přidá se ještě `holding` za plný počet – o kus víc. | Klíč i pro `v2/copy`, nebo jedno serverové volání pro celé přidání. |
| P2 | střední | kód | `/assets/scan/` se bere z cache `pokelandia-scan-v1` bez ověření a `activate` maže jen `pokelandia-shell-*`. Nový `detector.onnx` nebo runtime se ke stávajícím klientům nedostane; `.mjs` a `.wasm` se mohou rozejít. | Verze v adrese souboru, staré cache mazat. |
| P3 | střední | kód | Po aktualizaci service workeru zůstane na skeneru stará stránka, jen s toastem (`app.js:1583-1591`). Líně načítané `live-scan.js` a `lot-scan.js` pak přijdou z nové cache proti starému `ui.js` v paměti; změní-li se exporty, Live ani Hromada se nespustí. | Poznamenat „čeká obnovení“ a obnovit při nejbližší navigaci. |
| P4 | nízká | kód | První otevření Live stahuje 20 MB (14,8 MB wasm + 5,5 MB model); první inference bez zahřátí. | Zahřát model prázdným snímkem; začít stahovat už na obrazovce skeneru. |

### 3.7 Grading – jen kamera (`public/v2-grade-capture.js`)

| ID | Závažnost | Jak ověřeno | Co se děje | Oprava |
|---|---|---|---|---|
| G1 | střední | kód | „Nejostřejší ze tří“ měří ostrost na zmenšenině 280 px (`:300-325`). Zmenšení ~9× smaže právě to jemné rozmazání, o které jde. | Měřit na několika výřezech v plném rozlišení (rohy a hrany karty). |
| G2 | nízká | riziko | Každý záběr vytvoří tři plné canvasy 2560 × 1440 (≈ 15 MB každý) a neuvolní je (`:308-313`). iOS ≤ 16 má strop paměti canvasů 384 MB, novější stránku při nedostatku paměti ukončí. | Po použití `width = height = 0`. |
| G3 | návrh | – | Hrubé nalezení karty dělá barevný obrys a přímky; to je stejná úloha, jakou QuadDet řeší spolehlivěji. | Hrubou detekci vzít z `scan-detect.js`, přesné hrany nechat stávajícímu zpřesnění. |

## 4. Měření

Všechno na Macu M1 Pro, mimo projekt. Čísla z telefonů jsou odhady.

### 4.1 Detektor v prohlížečovém runtime (ort-web 1.31.1, WASM SIMD, 1 vlákno, Node)

| Vstup | Medián | Poznámka |
|---|---|---|
| 320 × 256 | 42 ms | |
| 416 × 320 | 63 ms | |
| 640 × 384 | 91 ms | dnešní Live view |
| 640 × 480 | 126 ms | |
| 960 × 736 | 330 ms | |
| 1280 × 960 | 514 ms | velikost, pro kterou je model navržen |

Vytvoření session 0,2–1,2 s. Pod zátěží stroje stejná inference trvala 250–350 ms, na telefonu při
zahřátí lze čekat podobný rozptyl.

### 4.2 Kolik karet detektor najde podle velikosti karty a vstupu

Syntetické stoly z fotek `runtime/scan-testset`. Velikost karty = podíl delší strany záběru.
Buňka: nalezeno / skutečně (falešné nálezy).

| Velikost karty | 960 px | 640 px | 512 px | 384 px |
|---|---|---|---|---|
| 42 % | 14/14 (0) | 14/14 (0) | 14/14 (0) | 12/14 (1) |
| 30 % | 29/29 (0) | 27/29 (1) | 27/29 (2) | 23/29 (6) |
| 22 % | 68/68 (0) | 67/68 (1) | 55/68 (13) | 39/68 (29) |
| 16 % | 124/131 (7) | 110/131 (21) | 66/131 (61) | 19/131 (73) |
| 12 % | 217/235 (18) | 99/235 (125) | 41/235 (144) | 17/235 (107) |

Zmenšovat vstup kvůli rychlosti tedy nejde bez ztráty malých karet.

### 4.3 Kolik pixelů potřebuje čtečka čísla

Zmenšované skutečné fotky, 7 karet (pokus se nedokončil, vzorek je malý). Počet karet s číslem
přečteným správně:

| Šířka karty | Ostrý obraz | Měkčí obraz |
|---|---|---|
| 160–200 px | 0/7 | 0/7 |
| 240 px | 2/7 | 1/7 |
| 300 px | 4/7 | 1/7 |
| 360 px | 6/7 | 2/7 |
| 480 px | 5/7 | 4/7 |

Výpočet pro 1080p (kratší strana 1080 px, hlavní kamera, karta 63 mm): z 20 cm má karta ≈ 440 px,
ze 40 cm ≈ 220 px. Ve 4K by to bylo 880 a 440 px.

### 4.4 Server

| Krok | 1 vlákno | 3 vlákna |
|---|---|---|
| Matcher, 1 výřez (fp32) | 154 ms | 60 ms |
| Matcher, 1 výřez (fp16) | 171 ms | 68 ms |
| Matcher, dávka 12 (fp16) | 2 110 ms | 785 ms |
| Číslo, 108 výřezů (rychlá mřížka) | 2 100–2 320 ms | 1 390–1 630 ms |
| Číslo, 180 výřezů (plná mřížka) | 3 440–3 640 ms | 2 540–2 760 ms |

Dávka matcheru nešetří nic (čas roste lineárně) a fp16 není na CPU rychlejší než fp32. Sada 25 fotek
dává stále 22 jistých, 0 špatně, 3 výběry.

## 5. Návrhy vylepšení

Náročnost: S = hodiny, M = 1–2 dny, L = několik dní, XL = týdny.

### Vlna 1 – opravy chyb (většinou S)

L3, L4, L5, L6, L8 + J3 (timeout v `api()`), L9, L10 + S4, L11, J1, J2, J4, J5, J6, S1, S2, P1, P2, P3,
H1, K1. Žádná z nich nemění architekturu a každá jde ověřit samostatně. S1 by měla jít první.

### Vlna 2 – plynulý live náhled

- **N1 Detektor ve Web Workeru (L).** Hlavní vlákno jen přebírá snímky (`requestVideoFrameCallback`,
  `createImageBitmap(video)`) a posílá je workeru. Worker detekuje a pro nové stopy rovnou vyřízne karty
  z téhož snímku (`OffscreenCanvas`, `convertToBlob`). V letu je vždy jen jeden snímek, ostatní se
  zahazují. Řeší L1 i L2. Bez `OffscreenCanvas` (Safari < 16.4) zůstane dnešní cesta. Nový soubor
  musí do seznamu `shell` v `sw.js`.
- **N2 Tracker s predikcí a kreslení v 60 fps (M–L).** Kanonické pořadí rohů, jeden objekt na stopu se
  stavy „předběžná / potvrzená / dobíhá / ztracená“. Karty leží, hýbe se telefon, takže mezi detekcemi
  stačí odhadnout jeden společný posun záběru z malého obrazu, nebo filtrovat s rychlostí. Štítky
  posouvat přes `transform` v `requestAnimationFrame`.
- **N3 Přizpůsobivá kadence a vstup (M).** V klidu a se známými stopami detekovat 2–3× za sekundu.
  Jsou-li karty menší než ~20 % záběru, přidat jednou za sekundu průchod na 960 px nebo dlaždice.
- **N4 Výběr nejlepšího snímku (M).** Pro novou stopu držet okno 3–5 detekcí a poslat nejostřejší
  a nejklidnější výřez.

### Vlna 3 – kamera a rozlišení

- **N5 Vyšší rozlišení pro záběr (M).** Žádat 3840 × 2160; detekce zůstává na 640 px. Dvojnásobek
  pixelů na kartu znamená číslo čitelné z dvojnásobné vzdálenosti. Nejdřív změřit, co telefony dodají.
- **N6 Čočka podle režimu, nezávisle na jazyce (M).** Viz K1, K2. Kde je `getCapabilities().zoom`,
  použít zoom 2× z ~20 cm místo makra.
- **N7 Wake Lock a automatická svítilna (S).**
- **N8 Hromada v plném rozlišení (M).** H1 + H2.

### Vlna 4 – rychlejší a přesnější identifikace

- **N9 Dvoustupňové čtení čísla (M).** Nejdřív jeden bod mřížky v každém ze 6 slotů (6–12 výřezů),
  plná mřížka jen ve slotu, kde číslo opravdu je. Odhad 24–30 výřezů místo 108, tedy 3–4× rychleji.
  K tomu kvantizace čtečky na int8 a dávkové `/read-number`.
- **N10 Priory relace (M).** Karty na stole bývají z jedné až tří sad. Při těsném souboji dotisků
  zvýhodnit sadu, která už v relaci padla s jistotou. Jen pro pořadí „asi“, nikdy pro „jistá“.
- **N11 Více snímků jedné karty (M).** Průměr embeddingů ze 2–3 výřezů, sčítání hlasů čísla.
- **N12 Termíny, fronta a binární přenos (M).** S2 + těla požadavků bez base64 (o třetinu méně dat).
- **N13 Čtečka čísla v telefonu (L).** Model má 4,2 MB a licenci Apache 2.0. Dává smysl až po N1 a N9.

### Vlna 5 – vlastní modely

- **N14 Detektor doladěný na malý vstup (L–XL).** Dnešní QuadDet (MobileNetV4-small, 1,4 M parametrů,
  Apache 2.0) je trénovaný na 1280 px. Doladit ho na syntetických stolech z 22 925 obrázků katalogu při
  512–640 px s malými kartami, v obalech, s odlesky a překryvy. Štítky jsou zadarmo. Vyhnout se
  architekturám s licencí AGPL.
- **N15 Malý embedding do telefonu (XL).** Student destilovaný z dnešního matcheru (5–10 MB) a index
  22 925 × 256 bajtů = 5,9 MB. Dal by okamžité „asi“ i offline. Dnešní matcher v prohlížeči nejde:
  44 MB a 0,5–0,8 s na výřez ve WASM už na M1. Podmínky licence DINOv3 pro destilát je třeba ověřit.
- **N16 Nevyužité části CardCorpus (M).** Sada obsahuje čtečku kódu sady a klasifikátor jazyka,
  které aplikace nepoužívá. Kód sady by rozhodoval dotisky i tam, kde číslo nestačí.

### UX

- **U1** Barva obrysu podle jistoty (hledám → asi → jistá) a krátký záblesk se zvukem při potvrzení.
  Vibrace na iOS webu spolehlivě nejde.
- **U2** Nápovědy z měřených veličin: „blíž“ (karta pod prahem čísla), „odlesk“, „drž chvíli“.
- **U3** Fronta „K potvrzení“ pro tisk a nejisté karty, hromadné akce na konci relace (řeší L9).
- **U4** Režim „karta na kartu“ na jednom místě: průběžné skenování bez dotyku s frontou a „Vrátit“.
  Otisk karty už výměnu na místě hlídá.
- **U5** Stránka alba 3 × 3 jako samostatný režim.
- **U6** Relace „Co vidím“ přežije obnovení stránky (IndexedDB).

## 6. Jak měřit, že se to zlepšilo

- Falešná kamera z `.y4m` přes Playwright (postup už existuje) + značky `performance.mark` v klientu:
  doba detekce, stáří snímku v okamžiku výřezu, latence požadavků, počet přepnutí identity stopy.
- Cíle: žádná úloha delší než 50 ms v hlavním vlákně během Live; první „asi“ do 1 s, „jistá“ do 2,5 s;
  na testovací sadě 0 špatně určených.
- Měřicí a reprodukční skripty z auditu jsou v `research/scan-audit-20261125/`.

## 7. Stav oprav (vlna 1, 25. 11. 2026)

Opraveno lokálně, **nenasazeno**. Zálohy původních souborů: `design/archiv/audit-vlna1-20261125/`.
Testy 253/253 (přibyl test v `tests/scan-match.test.mjs`). V prohlížeči ověřeno jen načtení modulů,
obrazovky skeneru bez chyb v konzoli a timeout/zrušení v `api()`; s kamerou a na telefonu neověřeno nic.

| Nález | Stav | Co se změnilo |
|---|---|---|
| S1 | opraveno | `photoOf()` čte rozměry z hlavičky a odmítá nad 16 Mpx; služba má `MAX_IMAGE_PIXELS` a varování jako chybu. |
| S2 | opraveno, repro potvrdilo | Fronta nejvýš 6 čekajících na linku, hlavička `X-Deadline-Ms`; prošlý požadavek se nepočítá. Chyba v modelu vrátí 500 místo visícího spojení. |
| S4, L10 | opraveno | 400/413 ze služby = `invalid_image`, plná fronta = `scan_busy`; klient vypne model až po dvou výpadcích za sebou a AI v live má strop 6 za minutu. |
| J5 | opraveno | Jedna karta: rozhodnutí jen podle obrázku platí jako jisté až od ~420 px delší strany karty; jinak výběr. |
| L8, J3 | opraveno | `api()` má timeout (výchozí 45 s) a `signal`; skener používá kratší časy a při odchodu požadavky ruší. |
| L3 | opraveno | Bere se ostřejší ze dvou až tří pohledů místo nefunkčního prahu. |
| L4 | opraveno | Do paměti ztracených stop jde tentýž objekt, ne kopie. |
| L5 | opraveno | `uid` stop je jedinečné pro celou stránku. |
| L6 | opraveno | Pořadí rohů se zarovnává na stopu, obrysy se splývajícími rohy se zahazují. |
| L2 | zmírněno | Výřez se bere z nevyhlazených rohů a jen když karta stojí. Úplné řešení je až worker (N1). |
| L7 | opraveno | „Nepoznáno“ se po 1,5 s klidu zkusí znovu, nejvýš třikrát. |
| L9 | opraveno | Jeden tisk se přidá hned s „Vrátit“, u více tisků se zeptá. Hromadně se přidají jen karty s jedním tiskem, zbytek ohlásí toast. |
| L11, L12 (část), L13 | opraveno | Chybějící výsledek se opakuje; lišta a SVG se přepisují jen při změně; ladicí globály pryč. |
| J1 | opraveno | „Skenovat znovu“ běžící sken zruší (`cancelScan()`). |
| J2 | opraveno | Chyba ve skenu uklidí spinner a nechá ruční hledání. |
| J4, J6 | opraveno | OCR se po neúspěšném načtení zkusí znovu; adresa nahrané fotky se uvolní a stejný soubor jde vybrat znovu. |
| K2 | opraveno pro Live a Hromadu | Tyto režimy nechávají výchozí hlavní kameru; makro čočku hledá jen skener jedné karty. Pozastavený stream se mezi režimy nepřenáší. |
| K1 | otevřené | Přidána jen pojistka, aby se při hledání čočky nevybrala přední kamera. Zbytek potřebuje výpis názvů z českého iPhonu. |
| K5 | opraveno | Wake Lock při běžící kameře. |
| H1 | opraveno | Fotka stolu jde nejdřív na serverový detektor (1280 px), lokální je záloha. |
| H2 | opraveno | Fotka se drží do 3200 px, výřezy se berou z ní. |
| H5 | opraveno | Toast řekne, kolik karet se nepřidalo. |
| P1 | zmírněno | Když `v2/copy` neodpoví, přidání se zastaví s chybou místo přidání plného počtu navíc. |
| P2 | částečně | Staré `pokelandia-scan-*` cache se mažou; číslo v `sw.js` je třeba zvednout při každé změně souborů v `/assets/scan/`. |
| P3 | opraveno | Po aktualizaci na obrazovce skeneru se stránka obnoví při dalším přechodu. |

Zůstává: L1, L14, L15, K3, K4, S3, S5, H3, H4, P4, G1–G3 a vlny 2–5.
Při nasazení: restart `pokelandia-scan` (změna `server.py`) a nové číslo cache v `sw.js`.
`scripts/browser-check.mjs` padá už při registraci (čeká nadpis „Máš sbírku jinde?“, který v UI není) –
nesouvisí s těmito změnami.

## 8. Stav vlny 2 (25. 11. 2026)

Hotovo lokálně, **nenasazeno**. Zálohy: `design/archiv/audit-vlna2-20261125/`. Testy 253/253.
Ověřeno v Chromiu s falešnou kamerou (`research/scan-audit-20261125/live-check.mjs`: tři karty
plující po stole, `/api/scan-match` odpovídá skript): karty se najdou, poznají a potvrdí číslem.
Na telefonu a v Safari neověřeno.

| Návrh | Stav | Co se změnilo |
|---|---|---|
| N1 | hotovo | Nový `public/scan-worker.js`: detekce i výřezy karet běží ve workeru, výřezy se berou z téhož snímku jako rohy (řeší L1 a L2). Bez module workeru, `OffscreenCanvas` nebo `createImageBitmap` zůstává původní cesta. Soubor je v seznamu `shell` v `sw.js`. |
| N2 | hotovo (jednodušší verze) | Obrysy a štítky se posouvají s každým snímkem displeje (`place()`), s predikcí podle změřené rychlosti rohů. Prvky se nepřepisují, jen posouvají; rozměry štítků se čtou jen při změně textu. Odhad společného posunu záběru zatím není. |
| N3 | část | S workerem běží detekce bez pauz, dokud se něco děje, a 3× za sekundu, když jsou všechny karty známé a v klidu. Větší vstup pro malé karty (L14) zatím ne. |
| N4 | hotovo ve vlně 1 | Ostřejší ze dvou až tří pohledů. |
| nové | opraveno | Otisk karty pro hlídání „výměny na místě“ se bral z jednotlivých pixelů a zamykal se v prvních snímcích; po ustálení obrazu kamery pak hlásil falešnou výměnu a kartu poznával znovu. Teď průměruje okolí 3 × 3 a pomalu sleduje změny obrazu. |

Měření v Chromiu na M1 Pro, 9 s běhu, CPU zpomalené 4× (přibližně střední telefon):

| | Úlohy nad 50 ms v hlavním vlákně | Součet |
|---|---|---|
| Detektor v hlavním vlákně | 16 (nejdelší 1,5 s) | 7,8 s |
| Detektor ve workeru | 3 | 0,5 s |

Vlastní práce stránky na jednu detekci je s workerem pod 2 ms (při 4× zpomalení ~12 ms, z toho 9 ms
převzetí snímku); detekce sama trvá ~100 ms ve workeru. Časy kroků ukáže `__livePerf()` v konzoli.

## 9. Stav vlny 3 (25. 11. 2026)

Hotovo lokálně, **nenasazeno**. Zálohy: `design/archiv/audit-vlna3-20261125/`. Testy 253/253.
Ověřeno falešnou kamerou 2560 × 1440 v Chromiu; skutečné telefony neověřeny.

| Návrh | Stav | Co se změnilo |
|---|---|---|
| N5 | hotovo, čeká na telefon | `camera.js` žádá rozlišení podle režimu: jedna karta a Live 2560 × 1440, Hromada 3840 × 2160 (dřív vše 1920 × 1080). Prohlížeč dá nejbližší, které umí. Pro zkoušení: `localStorage['poke-camera-res'] = 1080 / 1440 / 2160` platí pro všechny režimy. |
| – | hotovo | Live view bere plný snímek jen tehdy, když se z něj bude vyřezávat karta; jinak worker dostává kopii širokou 1280 px. |
| N6, K1 | připraveno k dořešení | `#scanner?camdebug=1` (v kterémkoli režimu) vypíše přes obraz názvy kamer, jazyk, skutečné rozlišení a schopnosti běžící kamery. Podle výpisu z českého iPhonu půjde pravidla čoček opravit bez hádání. |
| N7 | část | Wake Lock je z vlny 1; automatická svítilna ne. |
| N8 | hotovo ve vlně 1 | Hromada: detekce 1280 px na serveru, výřezy z fotky do 3200 px. |

Co zkontrolovat na telefonu:

1. `#scanner?mode=live&camdebug=1` – pole `video` (dostali jsme 2560 × 1440?) a `cameras` (české názvy).
2. Plynulost náhledu a zahřívání při 1440p; když to vadí, `poke-camera-res = 1080`.
3. `__livePerf()` – krok `bitmap` (převzetí snímku). V testu při 4× zpomaleném CPU trval 40 ms při
   1440p proti 6 ms při 720p; na telefonu s grafickým čipem by měl být kratší, ale změřené to není.
4. Hromada ve 4K: jestli telefon rozlišení dodá a fotka stolu se zpracuje.

Podle měření z kap. 4.3 vychází šířka karty z 20 cm na ~590 px (dřív 440) a ze 30 cm na ~390 px
(dřív 290), tedy číslo čitelné zhruba o třetinu dál.

## 10. Stav vlny 4 (25. 11. 2026)

Hotovo lokálně, **nenasazeno**. Zálohy: `design/archiv/audit-vlna4-20261125/`. Testy 253/253.
Měřeno skutečnými modely na 25 testovacích fotkách (`research/scan-audit-20261125/server/exp20_staged_number.py`).

| Návrh | Stav | Co se změnilo |
|---|---|---|
| N9, S3 | hotovo | Čtečka čísla se nejdřív podívá jedním výřezem na každý ze 6 slotů a celou mřížku čte jen ve dvou, kde něco jako číslo je (`cc_onnx.py`, `NumberReader.logits(staged=True)`). Důkladný průchod jednokartového skeneru dočte zbylé sloty, když ve vybraných nic jistého není. Kvantizace int8 ani dávkové `/read-number` nejsou. |
| H3 | část | Hromada potvrzuje číslo u prvních 24 nejistých karet (dřív 12); pořád po jedné. |
| N10 | hotovo, neměřeno | Live view: u těsného souboje dotisků jde první karta ze sady, kterou relace už viděla s jistotou. Mění jen pořadí odhadu „asi“, nikdy stav. |
| N12 | část | Termíny a omezená fronta jsou z vlny 1. Služba navíc nepadá do logu, když se klient mezitím odpojí. Binární přenos ne. |
| N11, N13 | ne | Více snímků jedné karty a čtečka čísla v telefonu. |

Dvoustupňové čtení proti čtení všech slotů (M1 Pro, 3 vlákna):

| Cesta | Výsledek (stejný před i po) | Výřezů | Medián čtení čísla |
|---|---|---|---|
| Jedna karta, plná mřížka | 22 jistých, 0 špatně, 3 výběry; číslo potvrzeno u 14 | 180 → 60 | 583 → 262 ms |
| Live a Hromada, rychlá mřížka | 21 jistých, 0 špatně, 4 výběry | 108 → 36 | 389 → 160 ms |

Bez pojistky pro důkladný průchod přišla jedna karta o potvrzení (21 jistých místo 22), proto tam je.
Časy čtečky jsou tu několikrát kratší než v kap. 4.4, kde měření běželo na zahlceném stroji; poměr
před a po je měřený ve stejném běhu.

## 11. Stav vlny 5 (25. 11. 2026)

Vlastní modely se v této session **netrénovaly**: na tomto stroji není PyTorch ani nástroje pro ONNX,
váhy detektoru jsou jen jako hotový ONNX a trénovací kód k němu neexistuje. Hotová je příprava
a jedna věc, která pomáhá hned. Lokálně, **nenasazeno**. Zálohy: `design/archiv/audit-vlna5-20261125/`.
Testy 253/253.

| Co | Stav | Popis |
|---|---|---|
| Generátor dat | hotovo | `research/scan-ml/synth_tables.py`: syntetické fotky stolu z 22 925 obrázků katalogu s přesnými rohy karet. Umí malé karty, libovolné natočení, perspektivu, překryvy, pět druhů pozadí, obaly, odlesky, stíny, pohybovou neostrost, šum a kompresi. Potřebuje jen numpy a OpenCV. |
| Měření detektoru | hotovo | `research/scan-ml/eval_detector.py`: nalezené karty a falešné nálezy podle velikosti karty a vstupu modelu. Poslouží jako brána pro jakýkoli nový detektor. |
| L14, N3 | hotovo | Live view se každý osmý snímek podívá vstupem 960 px; když uvidí malé karty, přepne na 960 px trvale („daleko“). Ve workeru to hlavní vlákno nestojí nic. V testu se šesti malými kartami našel všech 6. |
| Otisk karty | opraveno | Průměrovaná plocha se řídí velikostí karty; u karet užších než ~36 px v pomocném obrázku se výměna nehlídá (falešně hlásila). |
| N14 trénování | ne | viz plán níže |
| N15, N16 | ne | Malý embedding do telefonu a nevyužité části CardCorpus. |

Současný detektor na těžší syntetické sadě (160 stolů, 1 519 karet; nalezeno / všech, v závorce falešné):

| Velikost karty | Vstup 640 px | Vstup 960 px | Vstup 1280 px |
|---|---|---|---|
| 42 % | 21/24 (1) | 21/24 (0) | 21/24 (0) |
| 30 % | 54/66 (6) | 62/66 (1) | 60/66 (1) |
| 22 % | 151/197 (23) | 173/197 (10) | 172/197 (10) |
| 16 % | 146/261 (70) | 199/261 (37) | 224/261 (20) |
| 12 % | 181/638 (216) | 378/638 (145) | 460/638 (90) |
| 9 % | 38/333 (92) | 127/333 (127) | 214/333 (65) |
| celkem | 39 % | 63 % | 76 % |

Sada je záměrně těžší než první měření v kap. 4.2 (natočení, překryvy, obaly, odlesky, neostrost),
proto jsou čísla nižší. Syntetická data nejsou skutečné fotky; pořadí vstupů ale sedí s kap. 4.2.

### Plán trénování detektoru (N14)

1. **Prostředí:** stroj s grafickou kartou a PyTorch. Odhad pár hodin výpočtu na jeden běh.
2. **Model:** stejná architektura jako dnes (MobileNetV4-small, 1,4 M parametrů, výstup 15 kanálů),
   aby zůstalo dekódování v `scan-detect.js`. Váhy CardCorpus jsou pod Apache 2.0; zdroj modelu je
   v `research/scan-ml/cc_models.py`. Chybí ztrátová funkce a trénovací smyčka – ty je třeba napsat.
3. **Data:** `synth_tables.py`, desítky tisíc scén při vstupu 512–640 px s důrazem na karty 9–22 %
   záběru. K tomu skutečné fotky z telefonu jako ověřovací sada, ne trénovací.
4. **Brána:** `eval_detector.py` na pevné sadě (seed) a na skutečných fotkách. Nový model musí při
   640 px najít víc karet 12–22 % než dnešní při 960 px a nepřidat falešné nálezy u velkých karet.
5. **Nasazení:** export do ONNX, kvantizace int8, nové číslo cache `pokelandia-scan-*` v `sw.js`.

Než se do toho pustit: wide look na 960 px z této vlny řeší stejný problém bez trénování, jen za
cenu 2× delší detekce. Trénování se vyplatí, až telefony ukážou, že 960 px je na nich moc pomalé.

## 12. Nasazení a měna cen (25. 11. 2026)

Vlny 1–5 a přepínač měny jsou **nasazené** jako release `20261125-0119-b8303559` (sw shell-45), postavený
z živé verze `20261124-2310-edge-detectors` + změněných souborů. Po nasazení ověřeno: obě služby běží,
smoke test prošel, scan služba odmítá obrázky nad 16 Mpx (400), `scan-worker.js` se servíruje.

**Měna cen:** Profil → Nastavení → „Měna cen“. Volba se drží v zařízení (`localStorage['poke-currency']`),
bez volby platí Kč v češtině a USD v angličtině. Kurzy jsou denní fixing ČNB, nově všech 30 měn
(`server/cnb-fx.mjs`, `/api/options` → `fx.rates`). Přepočtená cena má tvar „≈ 13,65 £ (17,90 US$)“;
na dlaždicích a štítcích nad kamerou je bez závorky. Hodnota sbírky a přehled se přepočítávají na serveru.

Nepřepočítává se: částky, které se v aplikaci zadávají nebo vedou v Kč (Hromada a inzeráty, limity ve
Výměnách, kalkulačka gradingu, nabídky českých obchodů v řazení katalogu) a grafy historie cen.

## 13. Doladění detektoru na Macu (25. 11. 2026)

Detektor jde doladit na tomto Macu. Výsledný model **není nasazený**: na syntetických stolech je
výrazně lepší, na skutečných fotkách zblízka o něco horší než dnešní.

**Prostředí:** `~/.cache/pokelandia-tools/train-venv` (PyTorch 2.15 s MPS, timm, 871 MB), původní váhy
z veřejného repozitáře CardCorpus v `~/.cache/pokelandia-tools/cardcorpus-weights`.
**Skripty:** `research/scan-ml/train_detector.py` (trénink + export ONNX se stejným rozhraním),
`synth_tables.py` (data za běhu), `eval_detector.py`, `eval_real.py`.
**Zjištěné konvence modelu** (nikde nepopsané, změřené): velikost = odmocnina plochy karty, střed =
průměr rohů, rohy po směru hodin od toho s nejmenším x + y.

| Běh | Nastavení | Syntetické stoly, vstup 640 px | 25 skutečných fotek, 640 px |
|---|---|---|---|
| dnešní model | – | 573 / 1 451 (376 falešných) | 25 / 25, 0 nálezů navíc |
| 1 | 2 000 kroků, karty jen do 42 % záběru | 97 % na své sadě | 8 / 25 – zapomněl velké karty |
| 2 | 1 800 kroků, karty 9–80 %, páteř sítě se učí 5× pomaleji | 1 243 / 1 451 (199 falešných) | 24 / 25, 4 nálezy navíc, chyba rohů 1,4 % (dnes 1,1 %) |

Běh 2 po velikostech karet (vstup 640 px, nalezeno / všech): 9 % 285/377 (dnes 42), 12 % 428/505
(dnes 153), 16 % 294/317 (dnes 178), 22 % 117/125 (dnes 87), 60–75 % 35/35 (dnes 34/35).
Při vstupu 960 px model na velkých kartách selhává (14 / 25 skutečných fotek) – s ním by „wide look“
z kap. 11 nedával smysl a ani nebyl potřeba.

Jeden běh trvá 50–90 minut podle vytížení stroje (1,5–2,8 s na krok při dávce 16).
Model z běhu 2: `runtime/scan-ml/detector-ft-20261125/` (ONNX, váhy, log).

**Proč nenasazovat hned:** na skutečných fotkách přibyly falešné nálezy a jedna karta se nenašla.
Syntetická pozadí nejsou skutečné stoly a ruce. Chybí skutečné fotky z telefonu – jako ověřovací
sada a jako pozadí bez karet do tréninku. Další krok: 100–200 fotek (stůl s kartami z dálky,
jedna karta zblízka, prázdný stůl), pak třetí běh a brána: na skutečných fotkách nesmí být horší.

### Zkouška doladěného detektoru na telefonu (nasazeno 25. 11. 2026)

Release `20261125-0901-5abc752d` (sw shell-46) obsahuje model z běhu 2 jako `/assets/scan/detector-ft.onnx`.
Zapnutí jen pro dané zařízení: `#scanner?mode=live&detector=ft`, vypnutí `…&detector=std`
(`localStorage['poke-detector']`, stránka se sama obnoví). Zapnutý model pozná značka „⚡ FT“ v liště
Live view a `__livePerf().model`. S ním se nepoužívá pohled 960 px. Hromada a jedna karta běží dál
na původním modelu. V testu s falešnou kamerou našel FT model 3 ze 6 malých karet, původní
s pohledem 960 px všech 6 – syntetická scéna, na telefonu může vyjít jinak.

### Běhy 3 a 4 se skutečnými fotkami, nasazení (25. 11. 2026)

Uživatel dodal 21 fotek vyskládaných karet z webu (`runtime/scan-ml/real-photos-20261125/`, jen pro
lokální trénování). Karty na nich označil původní model při vstupu 960–1920 px
(`research/scan-ml/pseudo_label.py`, 717 karet); tři fotky zůstaly stranou na ověření, tři hromady
vynechány. `train_detector.py --real` je míchá do dávek (výřezy, zrcadlení, jas).

Vše při vstupu 640 px; nalezeno (falešných):

| Model | Odložené skutečné stoly (138 karet) | Syntetické stoly (1 451) | 12 odložených fotek zblízka |
|---|---|---|---|
| původní | 65 (50) | 573 (376) | 12 / 12, chyba rohů 1,1 % |
| běh 2 | 56 (62) | 1 243 (199) | 11 / 12, 4 nálezy navíc |
| běh 3 (+ 15 fotek stolů) | 97 (18) | 1 274 (160) | 8 / 12 |
| běh 4 (+ 13 fotek zblízka) | 99 (16) | 1 300 (139) | 11 / 12, chyba rohů 1,1 %, 0 navíc |

Běh 2 byl na skutečných stolech horší než původní model; to ukázaly až skutečné fotky.
**Nasazeno:** běh 4 jako `/assets/scan/detector-ft4.onnx`, výchozí pro všechny (release
`20261125-1229-96f802cf`, sw shell-48). Zpět na původní na daném zařízení: `#scanner?mode=live&detector=std`.
Modely: `runtime/scan-ml/detector-ft{,3,4}-20261125/`.

Slabiny měření: „pravda“ na skutečných fotkách je výstup původního modelu ve velkém rozlišení, ne
ruční označení; ověřovací sada je malá (3 stoly, 12 fotek zblízka); fotky z telefonu uživatele chybí.

## 14. Kamera při přepínání režimů, Hromada, focení v gradingu (25. 11. 2026)

Hlášení uživatele: při každém přepnutí režimu vyskočí dotaz na kameru; Hromada nesahá ke spodku
obrazovky; v gradingu chybí ukazatel náklonu, kontrola fotky ukazuje zdeformovaný náhled a měření
ze šikmé fotky nesedí. Opraveno lokálně, release `20261125-1448-8f2c4ee2` (sw shell-49) je sestavený
a po souhlasu uživatele **nasazený**. Zálohy:
`design/archiv/grading-kamera-20261125/`. Testy 254/254.

| Problém | Příčina | Oprava |
|---|---|---|
| Dotaz na kameru při každé změně režimu | Vlna 3 dala každému režimu vlastní stream (jiné rozlišení a čočka); pozastavený stream jiného režimu se zahodil a Safari se ptal znovu. Grading měl vždy vlastní stream. | `camera.js`: pozastavený stream se použije v každém režimu, rozlišení se mění přes `applyConstraints`. Grading si ho půjčí (`borrowKeptStream`) a při návratu do skeneru vrátí (`returnStream`). Ověřeno: jedno `getUserMedia` za Rozpoznat → Live → Hromada → Rozpoznat → Live → Grading → Hromada → průvodce gradingem. |
| Hromada nedosahuje ke spodku | Kamera měla pevný poměr 3:4, lišta pod ní. | Kamera přes celou obrazovku jako Live, nápověda a spoušť plavou dole (`app.css`, blok „The lot camera fills the screen“). |
| Zdeformovaný náhled, šikmé hrany | `neuralCorners()` v `v2-grade-centering.js` četla pole `quad`, které detektor nevrací, a serverovou odpověď škálovala dvakrát. Neuronový obrys se tak nikdy nepoužil a karta se hledala jen klasickými hranami, které na stole s odlesky vracely špatné rohy; rovnání podle nich deformovalo náhled i měření. | Opraveno: rohy z detektoru (ve workeru, záloha na stránce a na serveru), vybere se největší karta u středu. V testu se karta s lichoběžníkovou perspektivou (~12°) narovnala na čistý obdélník. |
| Chybí ukazatel náklonu | – | Pod nápovědou je měřák „Rovně nad kartou / Narovnej telefon / Nakloň víc“ s úhlem ve stupních a zeleným pásmem: líc a rub 0–4,5° (po chvíli 7°), šikmé snímky 18–50° ve vyžádaném směru. Úhel se počítá z obrysu karty (`tiltOf()` v `v2-grade-capture.js`); bez karty na Androidu ze snímače telefonu. |
| Šikmé snímky přijaté skoro rovně | Podmínka byla zkreslení stran ≥ 5 %, tedy asi 3–4°, i když nápověda chtěla 30–45°. | Podmínka je úhel ≥ 18° ve vyžádaném směru. |
| Detekce karty při focení | Barevný obrys a přímky; na rušném stole ztrácely kartu. | Živě běží stejný neuronový detektor jako v Live view (sdílený worker `detWorker()` v `scan-detect.js`), klasické hledání zůstává záloha. |
| Výběr nejlepšího snímku | 3 snímky za 0,1 s, ostrost na zmenšenině 280 px celého záběru. | 4 snímky za ~0,3 s, ostrost na samotné kartě do 900 px, nepoužité snímky se hned uvolní. Automatická spoušť je výchozí (vypíná se tlačítkem Auto). |

Neověřeno: skutečný telefon (Safari a dotaz na kameru, přesnost úhlu – ohnisková vzdálenost je
odhad 0,72 × delší strana), automatická spoušť (falešná kamera do vodítka nesedla, ověřena ruční spoušť).
Kontrola s falešnou kamerou: `research/scan-audit-20261125/grade-check.mjs <složka s card1.bmp> [zkosení]`.
Hodnocení 7,5, které se pak snížilo: místní odhad přichází hned, AI rozbor později a upraví ho; to je záměr.
