# AI grading: plán

Stav k 22. 11. 2026. **Všechny fáze G0–G7 jsou nasazené** ve vydání `20261122-2103-a21957bc` (schéma 13, mezipaměť `pokelandia-shell-23`), viz kap. 0, 0.1 a 0.2. Neověřené zůstává focení skutečným telefonem a přesnost proti skutečným certifikátům.

## 0. Stav implementace (G0 + G1, 22. 11. 2026)

| Část | Soubor | Poznámka |
|---|---|---|
| Tabulky firem a matematika | `public/v2-grade-standards.js` | PSA, BGS, CGC, TAG, SGC, ACE, PCA a vlastní dílčí známka Pokelandie. Data jsou v JS modulu, ne v `data/…json`, aby měřič fungoval offline z mezipaměti service workeru. Každý řádek má zdroj a jistotu. Pravidlo: naměřený poměr splní hranici, když se na ni zaokrouhlí (55,4 → 55/45). Nezveřejněný limit rubu se odvodí z nižší známky. PSA tolerance 5 % platí pro 7–9. |
| Počítačové vidění | `public/v2-grade-cv.js` | Hrubý obrys na zmenšené fotce, přímky hran s přesností pod pixel, homografie na 63 × 88 mm s okrajem 1,5 mm (až 32 px/mm), řez = nejvnější skok do barvy podložky (nebo nejsilnější skok u nejednolitého pozadí), rámeček = první ostrý skok barvy, zpřesněný jemnou derivací a parabolou. Nejisté automatické obrysy (hrany nejsou rovné, poměr stran nesedí) jdou uživateli jako rohy ke kontrole, rozptýlené čáry se označí jako nejisté. |
| Obrazovka | `public/v2-grade-centering.js`, `public/v2-grade.css` | `#centering?card=…&printing=…&copy=…` nebo `?report=…`. Focení přes systémový fotoaparát (`capture`), nahrání, 8 čar se 2 úchyty, tažení celé čáry, lupa 4 × 4 mm, posun po 0,05 mm (i šipkami), ruční rohy, otočení o 180°, varování (px/mm, šikmý snímek, nerovné hrany, nejistota, šikmý ořez). Vlastní styl se připojí z modulu, `app.css` ani `v2.css` se neměnily. |
| Uložení | `server/v2/grade-reports.mjs`, migrace 11 | Server čáry zkontroluje a poměry i známky přepočítá stejným kódem. Náhled každé strany JPEG ≤ 800 kB, nejvýš 150 měření na účet. |
| Vstupy | `public/v2.js`, `public/v2-grading.js`, `public/v2-copies.js` | Řádek „AI grading – změřit centrování“ ve výsledku skeneru (vložený z `v2.js`, `pack.js` beze změny), panel v Gradingu se seznamem měření, tlačítko Centrování a ikona u každého kusu v detailu karty. |
| Testy | `tests/grade-standards.test.mjs`, `tests/grade-cv.test.mjs`, `tests/grade-reports.test.mjs` | 14 testů. Celá sada 173/173, `check-release` prošel. |

**Naměřená přesnost:**
- Syntetické fotky se známými okraji (perspektiva, vyhlazení hran, rozmazání, šum): chyba okraje do 0,003 mm a poměru do 0,06 bodu při 12, 19 i 33 px/mm. Modrý rub i tmavý okraj na tmavé podložce do 0,01 mm.
- Prohlížeč (Chrome v aplikaci): katalogový obrázek na tmavé podložce, 12 Mpx, otočení o 3° a −4° nebo zkosení dává stejný výsledek. Zpracování trvá 0,5–0,7 s. Čáry vizuálně sedí na hraně i rámečku.
- **Skutečné fotky z inzerátů** (`runtime/scan-testset`, 25 karet v ruce, v obalu, na rušném pozadí, 7–17 px/mm): automatika najde kartu jistě jen u menšiny. 20 fotek skončí ruční kontrolou rohů, u 4 jsou čáry označené jako nejisté a 1 má výsledek bez varování (vizuálně správný). Po ručním označení rohů měření na skutečné fotce funguje (Poliwrath ze základní edice: čáry na hraně a na přechodu žluté do modré).

**Z toho plyne pro G2:** spolehlivost na skutečných fotkách stojí na postupu focení (tmavá podložka, karta bez obalu, 2×). Průvodce focením s živou kontrolou obrysu proto patří hned do G2. K tomu odolnější detektor obrysu pro nejednolité pozadí (úsečky a hledání čtyřúhelníku) a měření na fotkách z telefonu uživatele (kap. 7.1).

## 0.1 Stav implementace G2 (22. 11. 2026)

| Část | Soubor | Poznámka |
|---|---|---|
| Hledání karty podle přímek | `public/v2-grade-cv.js` (`edgeMap`, `lineQuad`, `quadScore`, `borderBands`) | Barevné hrany s ořezem nemaxim, Houghova transformace hlasující jen ve směru gradientu, čtyřúhelníky ze dvou téměř rovnoběžných dvojic, skóre podle podílu obrysu na skutečné hraně, poměru 63 : 88 a velikosti. Vnitřní rámeček se vymění za obklopující hranu karty. Dorovnání obrysu z přímek hledá nejbližší silný skok barvy, ne barvu podložky. Na tmavé podložce má přednost barevná maska. Nová kontrola: pás 0,35–0,8 mm uvnitř hrany musí mít na všech stranách barvu okraje (dvě a víc „cizích“ stran = obrys neprošel, jedna = hrana k ručnímu ověření). |
| Kontroly kvality | `public/v2-grade-quality.js` | Rozlišení (méně než 12 px/mm = dofotit, pod 20 varování), ostrost jako šířka hrany 20–80 % (víc než 0,3 mm = dofotit), odlesky v mřížce 6 × 8 s pojmenovaným místem (roh, hrana, plocha), expozice, šikmost, prohnutí. U šikmých snímků kontroluje náklon přes správnou osu. Každý problém má úroveň a místo na kartě v mm. |
| Průvodce focením (od 23. 11. nahrazen průvodcem z kap. 0.3) | `public/v2-grade-capture.js`, `public/v2-grade.css` | Živá kamera na celou obrazovku: kroky Líc, Rub, Šikmo ↕, Šikmo ↔ (u foilových tisků povinné, jinak doporučené), obrys karty v náhledu, kontroly (karta, celá, detail ≥ 20 px/mm, rovně nebo náklon, bez odlesku, světlo, klid), automatická spoušť po 0,7 s splnění, ImageCapture v plném rozlišení, jinak celý snímek videa, přepínač zoomu 2×, přechod na systémový fotoaparát. Po zavření kamera končí. |
| Dofocení | `public/v2-grade-centering.js` | Fotka s problémem úrovně „dofotit“ průvodce nepustí dál a řekne proč („Odlesk v levém horním rohu (63 %)…“). Na stránce je místo vyznačené na kartě a u problému tlačítka Vyfotit znovu / Jiná fotka. Záložka Šikmo ukazuje narovnané šikmé snímky. |
| Uložení | `server/v2/grade-reports.mjs` | Šikmé snímky (`front_tilt_h`, `front_tilt_v`) s čísly kvality a problémy v `grade_photos.quality`, problémy stran v centrování. Migrace se neměnila (sloupce byly připravené ve v11). |
| Testy | `tests/grade-quality.test.mjs`, `tests/grade-cv.test.mjs`, `tests/grade-reports.test.mjs`, pomocník `tests/grade-synthetic.mjs` | Ostrá a rozmazaná fotka, odlesk v rohu, šikmé snímky obou os, rušné pozadí s palcem přes hranu, ukládání šikmých snímků. Celá sada 181/181. |

**Výsledky:**
- **Skutečné fotky z inzerátů (25 karet v ruce, v obalu, 7–17 px/mm):** obrys karty se automaticky najde a projde kontrolami u 11 fotek (dřív 5). Zbylých 14 jde uživateli jako rohy ke kontrole a obrys je u většiny z nich předvyplněný správně. Chybný obrys, který by prošel jako jistý, se už neobjevil (kontrola pásu okraje). Rámeček na těchto fotkách často zůstává označený jako nejistý. Nízké rozlišení a rozmazání kontrola kvality správně hlásí. Tyto fotky by průvodce nepřijal.
- **Průvodce v prohlížeči** s umělou kamerou (plátno se scénou karty na tmavé podložce, 1920 × 2560): celá sada 4 snímků se nafotí sama za 9,8 s. Kontrola odlesku zachytí bílou skvrnu přes roh, průvodce zůstane otevřený a po odstranění odlesku proběhne dofocení (2,2 s). Uložený report má 4 fotky (35–188 kB) a znovu se otevře se záložkou Šikmo.
- **Neověřeno:** skutečný fotoaparát telefonu (ImageCapture na Androidu, rozlišení videa v Safari na iOS, ostření, zoom 2×) a výkon živé kontroly na slabším telefonu. Tohle je další krok, nejlépe s kartami na tmavé podložce, změřenými i kamarádovou kalkulačkou.

**Cíl.** Ze skeneru nebo z detailu kusu jde otevřít AI grading. Aplikace provede uživatele focením (kolmo líc a rub, šikmo kvůli foilu, detaily na vyžádání) a změří centrování přesně jako kalkulačka centrování: okraje, značky kolem hran, ruční doladění čar. Pak AI projde rohy, hrany a povrch a výsledek ukáže nad kartou: naměřené hodnoty, vlastní skóre Pokelandie, odhad pro PSA, BGS, CGC, TAG a ACE a potenciál „vyplatí se gradovat“. Když fotka nestačí, aplikace řekne, co přesně dofotit. V sekci Grading jde stejně projít celou sadu, s rozumným hodinovým limitem AI.


## 0.2 Stav implementace G3–G7 (22. 11. 2026)

| Fáze | Soubory | Co dělá |
|---|---|---|
| **G3** AI rohy, hrany, povrch | `public/v2-grade-wear.js`, `public/v2-grade-score.js`, `server/v2/grade-ai.mjs`, migrace 13 `grade-ai-jobs` | Bělení z pixelů (pás 0,7 mm u řezu a rohy, závažnost 0–3, stříbrný okraj = neposouditelné). Telefon pošle kontaktní list 8 rohů (9 × 9 mm) a 8 hran (70 % délky, hrana nahoře) v plném rozlišení plus narovnaný líc, rub a šikmé snímky. Server je zařadí do fronty (`grade_ai_jobs`, vstupy se po vyhodnocení mažou) a model (Ollama Cloud, výchozí `kimi-k3`, `OLLAMA_GRADE_MODEL`) dostane dva dotazy souběžně: rohy a hrany, povrch. Odpovědi se čistí (typy, rozsahy, chybějící místa). `estimate()` z nich spočítá dílčí známky, skóre Pokelandie (průměr, nejvýš +1 nad nejhorší) a simulací (600 průchodů, se semínkem) pravděpodobnosti známek u 7 firem včetně Pristine. Místo, které model neviděl, nese v simulaci 25% možnost vady. Limity: člen 30 karet za hodinu a 100 denně, nepřihlášený 3 denně, admin 300, celá aplikace `POKELANDIA_GRADE_AI_DAILY` (1 500). Dofocení stejného reportu je 2× zdarma, nevydařená úloha se nestrhává. Výsledek: skóre, lišty dílčích známek, šance u firem, důvody, špendlíky vad na kartě a výzva k dofocení neviditelných míst. Bez klíče funguje náhled jen z centrování a bělení. |
| **G4** šablona z katalogu | `public/v2-grade-template.js` | Lokální obrázek karty (`/assets/card-fronts/…`) se přiloží na narovnanou fotku. Hledá se korelace gradientů ve vnitřku karty (7 mm od řezu), nejdřív hrubě při 3 px/mm (posun ±3,2 mm, měřítko 0,985–1,015), pak jemně při 8 px/mm s parabolou. Rámeček šablony posunutý o nalezený posun je metoda B. Kde metoda A nenašla rámeček, nastoupí B. Kde se liší o víc než 0,15 mm, A se označí jako nejistá a B se nabídne (bílá čárkovaná čára, tlačítko „Použít polohu podle šablony“). |
| **G5** potenciál a zásilka | `potential()` ve `v2-grade-score.js`, `GET /api/v2/grade-plan`, kalkulačka v `public/v2-grading.js` | Potenciál: Top kandidát, Stojí za zvážení, Spíš ne, Neposílat. Odkaz „Spočítat, jestli se vyplatí“ otevře kalkulačku s tiskem a šancí na 10. Plán zásilky pro vybraná měření: služba z ceníku, cena bez gradingu z katalogu, šance na 10 u firmy služby, pole Cena v 10, očekávaný zisk (`gradingCalc`), součty, varování (limit deklarované hodnoty, minimum karet, chybějící doprava) a export CSV. Měření bez AI dostanou odhad jen z centrování a za neviděná místa nejistotu. |
| **G6** více karet | `public/v2-grade-batch.js`, `server/v2/grade-batch.mjs` | `#grade-batch`: výběr vlastněných tisků (filtr edice a cena, nejcennější nahoře, nejvýš 60). Dávka založí rozpracované reporty (`status='draft'`, mezi měřeními se nezobrazují). V režimu dávky má obrazovka měření tlačítko „Uložit, ohodnotit AI a další karta“. AI úlohy dávky při vyčerpaném hodinovém limitu čekají ve frontě a strhnou se až při spuštění (`error='waiting_quota'`, kontrola každých 5 minut). Stránka dávky ukazuje stav, skóre, šanci na PSA 10 a plán zásilky z hotových karet. |
| **G7** kalibrace a modely | `GET /api/v2/grade-calibration`, `research/grade-eval/` | Páry odhad a skutečná známka vznikají samy, když kus s reportem dostane certifikát. Zveřejní se shoda nejpravděpodobnější známky, shoda ±1 a Brierovo skóre P(10) po firmách, až od 50 párů. Do té doby Grading ukazuje jen počet. `grade-eval.mjs` srovnává modely na fotkách se stejnými vstupy jako aplikace, s volitelnými štítky (README). |

**Ověřeno:**
- Testy: celá sada 203/203, `check-release` prošel. Nové testy: `grade-wear`, `grade-score`, `grade-ai` (falešný model: fronta, čištění odpovědí, limity, zdarma dofocení, vrácení kreditu, přepočet po posunu čar), `grade-template` (posun tisku −0,8 a +0,5 mm najde na 0,06 mm, cizí karta neprojde), `grade-batch` (kandidáti, rozpracované reporty, čekání na limit, kalibrace) a plán zásilky v `grade-reports`.
- Prohlížeč se skutečným modelem kimi-k3:
  - Celá dávka: průvodce, šablona (shoda 92 %, všechny strany souhlasí), uložení, AI za 3–15 s a přechod na další kartu.
  - Výsledek AI na kartě, plán zásilky a panel Gradingu.
  - Model sám našel bílou čáru na hraně rubu („white line along left edge“, závažnost 2). Odštípnutý roh rubu zachytilo měření z pixelů.
- Skutečné fotky z inzerátů v `grade-eval` viz `research/grade-eval/README.md`.

**Neověřeno:**
- skutečný telefon (fotoaparát, výkon),
- přesnost známek proti skutečným certifikátům (chybí označená sada),
- produkční nasazení.
## 0.3 Průvodce gradingem (23. 11. 2026)

Uživatel vnímal grading jako nepřehledný: hodně textu, záložky, osm čar, trojúhelníky z detekce obrysu v kameře a příliš citlivé kontroly. Proto `#centering` je teď celoobrazovkový průvodce ve stylu skeneru (`public/v2-grade-wizard.js`):

1. **Příprava**: karta, tři rady s ikonami (vyndat z obalu, tmavá podložka, světlo bez blesku), „Jdeme na to“. Bez karty nabídne nejdřív skener, jinak se nedá ukázat cena.
2. **Focení** líce a rubu, u foilových tisků (a u neznámého tisku) dva šikmé snímky, které jdou přeskočit. Kamera ukazuje jen rámeček ve tvaru karty (u šikmých lichoběžník). Rámeček je bílý, dokud kartu nenajde, pak žlutý, a když všechno sedí, zezelená a obtáhne se ukazatelem průběhu. Pod ním je jedna rada s piktogramem v pořadí, v jakém se věci opravují: polož kartu do rámečku, oddal, přibliž, drž rovně / nakloň, odlesk, světlo, drž v klidu, fotím. Obrys a jednotlivé kontroly jsou schované pod ikonou oka. Kontrola je tolerantnější (`LIVE` ve `v2-grade-capture.js`: náklon 7 %, klid 2 %, odlesk 3 %, držení 550 ms) a po 7 s bez fotky povolí ještě víc (14 px/mm, náklon 10 %). Po dalších 4 s se ukáže „Nejde to? Klidně zmáčkni spoušť“. Fotka se stejně změří celá a kontrola řekne, jestli ji opakovat.
3. **Kontrola fotky**: narovnaná karta a odznak, nadpis „Tahle je dobrá“ / „Projde to“ / „Tuhle radši vyfotíme znovu“ / „Kartu jsem na fotce nenašel“, jedna věta lidsky a štítky Ostrá, Celá karta, Bez odlesku, Dost detailu. Nevydařená fotka má „Vyfotit znovu“ jako hlavní akci a „I tak pokračovat“ vedle. Nenalezená karta nabídne ruční označení rohů v detailu. Povedený šikmý snímek se nekontroluje, průvodce jde rovnou dál.
4. **Hodnocení**: uložení, výřezy pro AI a čekání na frontu (`v2/grade-ai`), bez AI jen odhad z centrování. V dávce se po fotkách uloží, AI se zařadí do fronty a otevře se další karta.
5. **Výsledek**: slab s fotkou karty a známkou (štítek „Odhad Pokelandie“), „Nejspíš PSA 9“, sloupce šancí na 10 / 9 / 8 / ≤ 7, čtyři dlaždice (centrování, rohy, hrany, povrch) se slovem a hlavní vadou, ceny ve slabu a verdikt „Vyplatí se poslat / Na hraně / Spíš neposílat“ s odkazem na kalkulačku (předvyplní šanci na 10, cenu v 10 i cenu bez desítky). Bez AI se píše „Zatím to vypadá na PSA …, jen podle centrování“ a nabídne se „Zkontrolovat AI“. Pod tím: Vyfotit znovu, Detail měření, další firmy.

**Ceny ve slabu** zatím nemáme z prodaných aukcí (kap. 9). `public/v2-grade-value.js` je odhaduje z ceny bez gradingu násobky, které klesají s cenou karty (PSA 10: 4× u karty za 5 €, 3× za 50 €, 2,5× za 300 €, 2× od 1 500 €, logaritmicky mezi body) a mají spodní hranici (slab v 10 aspoň 25 €). Výsledek je označený jako hrubý odhad. Uživatel tuto variantu schválil 23. 11. 2026.

**Detail měření** je dosavadní nástroj s osmi čarami na `#centering?detail=1` (stejný stav obrazovky jako průvodce). Jeho tlačítka „Vyfotit s průvodcem“ a „Vyfotit znovu“ otevřou průvodce na daném kroku. Starý překryvný fotoaparát (`openWizard`) a jeho styly jsou pryč. API a data `grade_reports` se nemění.

**Ověřeno:** testy 211/211 (nové `tests/grade-wizard.test.mjs`: rady živé kontroly na syntetických snímcích, povolení po čase, šikmé kroky, ceny ve slabu). Prohlížeč na 375 px s falešnou kamerou (plátno s obrázkem karty): příprava, přibliž → drž v klidu → super → automatická fotka, kontrola dobrá i „vyfotíme znovu“, šikmý krok s přeskočením, uložení, výsledek bez AI i s podstrčeným výsledkem AI, detail měření, obrazovka Grading. Snímky: `wiki/screenshots/2026-11-23-grading-wizard/`.

**Neověřeno:** skutečný telefon (zvlášť iOS Safari a ImageCapture) a skutečný běh AI z průvodce (lokálně bez klíče Ollama).

### 0.3.1 Záložka Grading ve skeneru (23. 11. 2026)

Skener má třetí režim **Grading** (`#scanner?mode=grade`, `gradeTab()` v `public/pack.js`): čtyři kroky (poznám kartu, vyfotím líc a rub, detail rohů a povrchu, známka a cena ve slabu) a tlačítko **Začít**. To otevře `#centering?start=1`: nový stav a průvodce rovnou na kameře u líce. Na telefonu mají režimy krátké popisky bez ikon. Kartu průvodce pozná z narovnaného líce, a to na pozadí, zatímco uživatel kontroluje fotku nebo fotí rub. Používá `identifyPhoto()` v `public/scan-flow.js` se stejnými zdroji jako skener: obrazový model `scan-match`, čtení čísla a názvu v zařízení s `identify` a AI `scan-ai`. AI má poslední slovo. Model a zařízení platí jen tehdy, když si neodporují. Blok v `public/v2-grade-identify.js` ukazuje „Poznávám kartu…“, „Poznal jsem kartu“ nebo „Kartu jsem s jistotou nepoznal“. Nabízí návrhy, hledání, „Jiná karta“ a výběr tisku (ten rozhoduje o ceně a o šikmých snímcích). Před uložením hodnocení průvodce na rozpoznání chvíli počká. Uložený report si nově pamatuje i ručně změněnou kartu (`save()` posílá s `id` i tisk nebo kartu). Zavření vrací na záložku skeneru.

Ověřeno v prohlížeči na 375 px s falešnou kamerou a lokální službou modelu (`deploy/scan-service`). Model kartu Base Set Charizard poznal sám. Bez modelu se nabídl výběr a karta se našla hledáním „4/102“. Report se uložil s kartou i tiskem. Testy 218/218. Neověřeno: AI `scan-ai` (lokálně bez klíče) a skutečný telefon.

### 0.3.2 Kvalita focení, měřicí překryv a podklady (24. 11. 2026)

**Problém z telefonu:** průvodce často hlásil „kartu jsem nenašel“. Kamera při focení poskočila a fotka byla větší, s menší kartou. Příčinou bylo `ImageCapture.takePhoto()`, které na Androidu přepne snímač do fotorežimu s jiným záběrem (4:3 místo 16:9 náhledu). Kartu pak měření hledalo na celé fotce znovu od nuly.

**Opravy v pipeline:**
- **Fotka = snímek videa:** fotka je snímek videa v nejvyšším rozlišení, které telefon dá (`openCamera` žádá 4096 × 2160, plynulé ostření). `takePhoto()` se použije jen u malého videa (pod 2 500 px) a jen tehdy, když má fotka stejné proporce jako náhled. Proto nic neposkočí a záběr se nezmění.
- **Hledání jen v rámečku:** živá kontrola hledá kartu jen ve výřezu kolem rámečku (+14 %), takže rušivý stůl mimo rámeček kartu nepřebije. Na výřezu běží hledání přímých hran v každém snímku.
- **Obrys z živého obrazu:** obrys karty z posledního živého snímku jde s fotkou jako nápověda (`takePhoto(key, blob, hint)`). Když automatické hledání na fotce selže, nebo najde něco jiného (jinou velikost či polohu), měření začne od tohoto obrysu a zpřesní ho (`trustHint` ve `v2-grade-centering.js`).
- **Svítilna:** tlačítko se ukáže, když ji telefon nabízí (Android Chrome; iOS Safari ji stránkám nedává). Po 1,5 s tmy se rozsvítí sama, pokud ji uživatel sám nevypnul. Odlesk při rozsvícené svítilně dostane vlastní radu. Opravdovou tmu pozná i bez nalezené karty. Tmavou podložku, kterou doporučujeme, za tmu nepovažuje.
- **Víc detailu:** ukládaný náhled má 1 760 px na výšku (20 px/mm, dřív 1 200) a líc, rub a šikmé snímky jdou do AI v 1 600 px (dřív 1 024). Kvalita JPEG se přizpůsobí limitu serveru (800 kB na náhled, 1,5 MB na vstup AI).
- **Průběžné ukládání:** report se uloží po každé přijaté fotce, takže pád aplikace práci nesmaže. Uloží se i po úpravách na výsledku.

**Měřicí překryv** (`public/v2-grade-overlay.js`) je na výsledku pod dílčími známkami:
- Narovnaná karta s čarami řezu (bílá) a tištěného rámečku (růžová), s přepínačem líc / rub.
- Pod ní čtyři zvětšené okraje: 7 mm přes hranu a 4,5 mm podél ní, uprostřed. V každém je šířka v mm a pásmo, kde musí ležet rámeček pro PSA 10 (zelené, nebo červené, když tam neleží) a pro PSA 9 (žluté). Pásma mají řádově desetiny milimetru, proto jsou ve výřezech, ne přes celou kartu.
- Poměry vlevo/vpravo a nahoře/dole a nejlepší PSA, kterou centrování dovolí.
- **Upravit hrany:** čáry jdou táhnout na kartě (s lupou) nebo přesněji ve výřezu, kde se posune bližší z obou čar. Posun po 0,05 mm a „Vrátit automatické“ jsou po ruce. Ručně posunutý rámeček se srovná rovnoběžně s řezem. „Hotovo“ uloží změnu a skóre AI se přepočítá na serveru.

**Podklady:** líc, rub a oba šikmé snímky s náhledem a stavem (v pořádku, radši přefotit, chybí, doporučeno u foilu). U každého jde přefotit (průvodce se pak vrátí na výsledek), nahrát vlastní fotku nebo ji smazat. Fotka bez karty původní nepřepíše. Poslední stranu s měřením smazat nejde. Změněné podklady nebo hrany ukážou „Ohodnotit znovu“. Video z kap. 0.3 zůstává pod podklady.

**Uložit ke kartě:** výsledek ukazuje „Uloženo u karty …“ s odkazem na kartu, nebo tlačítko „Uložit ke kartě“, když jsou neuložené změny.

Ověřeno: testy (nově rušivé pozadí mimo rámeček, opravdová tma a tmavá podložka) a prohlížeč na 375 px s falešnou kamerou na rušivém pozadí. Karta se našla a fotka měla 21 px/mm. Úprava hrany ve výřezu změnila 56/44 na 53/47 a uložila se. Fungovalo nahrání i smazání šikmého snímku a automatické rozsvícení svítilny se simulovanou schopností `torch`. Neověřeno: skutečný telefon (rozlišení videa na iOS a Androidu, svítilna).

## 1. Shrnutí návrhu

1. **Centrování měří počítačové vidění v telefonu, ne AI.** Je to geometrie a jazykové modely ji měří špatně. Měření je zdarma, bez limitu, funguje offline a uživatel může čáry posunout. Čím víc pixelů na milimetr, tím přesnější výsledek, proto grading fotí v plném rozlišení fotoaparátu, ne z náhledu videa.
2. **Přednost Pokelandie: známe přesnou kartu.** Skener ji už určil, takže máme oficiální obrázek z katalogu. Fotku na něj přiložíme (registrace obrazu) a vnitřní rámeček najdeme z celé ilustrace, ne jen z přechodu barvy na okraji. To funguje i u full-artů a texturovaných karet, kde běžné kalkulačky selhávají.
3. **AI hodnotí jen to, co geometrie neumí:** bělení a odřené rohy, otlučené hrany, škrábance, tiskové čáry, promáčkliny, sklad. Dostává výřezy ve vysokém rozlišení a odpovídá strukturovaně, s jistotou a polohou vady. Bělení na modrém rubu navíc měří i pixelová metrika, AI ji jen potvrzuje.
4. **Každý výsledek má nejistotu.** „Líc 54/46 ± 0,8“ u hranice PSA 10 (55/45) znamená „dofoť ostřeji nebo dolaď čáry“. Odhad PSA je rozdělení pravděpodobnosti (např. 10: 35 %, 9: 50 %, 8: 15 %), ne jedno číslo.
5. **Smyčka „dofoť“.** Když je oblast v odlesku, rozmazaná nebo AI váhá, výsledek ukáže místo na kartě a řekne, jak ho vyfotit. Přepočítá se jen ta část.
6. **Napojení na to, co už aplikace má:** šance na 10 jde rovnou do kalkulačky „Vyplatí se grading?“ (`public/v2-grading-math.js`), ceník služeb z `data/grading-prices.json`, report se uloží ke kusu (`copies`). Až uživatel později zadá skutečný certifikát PSA, dvojice odhad a skutečná známka slouží ke kalibraci.

## 2. Jak se karty Pokémon gradují

Ověřeno 22. 11. 2026 na stránkách firem. Kde stránka robotům nejde otevřít, z kopie ve Wayback Machine. Zdroje [P1] atd. jsou v kap. 10. Tabulky se mění (PSA v lednu 2025, Beckett v říjnu 2026), proto patří do datového souboru s datem ověření, ne do kódu.

### 2.1 Čtyři kritéria

Všechny firmy hodnotí **centrování, rohy, hrany a povrch**. TAG přidává rozměry karty. Celková známka není průměr: nejhorší vlastnost táhne dolů.
- **BGS:** „nejnižší dílčí známka váží nejvíc“. Celková známka je jen výjimečně o víc než 2 stupně nad nejnižší dílčí (10/6/10/10 = 7). Gem Mint 9,5 chce aspoň tři dílčí 9,5 a čtvrtou aspoň 9 [B2].
- **ACE:** celková známka nikdy není o víc než 1 stupeň nad nejnižší dílčí [A2].
- **Ximilar** (API, ne grading firma) počítá geometrický průměr, líc 70 % a rub 30 %.

### 2.2 Centrování: tolerance líc / rub

Poměr se měří zleva doprava a shora dolů, vždy **v nejhorším místě karty**. U šikmo oříznuté karty („diamond cut“) PSA měří v nejhorším bodě náklonu [P1][P4].

| Známka | PSA [P1] | BGS (stará stupnice) [B1] | CGC [C1] | TAG [T1] | SGC [S1] | ACE [A1] |
|---|---|---|---|---|---|---|
| Nejvyšší | — | **Pristine 10**: 50/50 líc, 60/40 rub. Nový web od 10/2026: **55/45 rub** [B3] | **Pristine 10**: 50/50 | **Pristine 10** (990–1000 b.): 51/49 líc, 52/48 rub | **Pristine 10**: 50/50 | — |
| 10 | **55/45 líc, 75/25 rub** | — | **Gem Mint 10**: 55/45 líc, 75/25 rub | **Gem Mint 10** (950–989 b.): 55/45 líc, 65/35 rub | 10: 55/45 | méně než 60/40 (rub neuvádí) |
| 9,5 | neexistuje | 50/50 jedním směrem a 55/45 druhým, rub 60/40 | Mint+, bez čísla | neexistuje | bez čísla | neexistuje |
| 9 | 60/40 líc, 90/10 rub | 55/45 oběma směry, rub 70/30 | 60/40 / 90/10 (jen sport) | 60/40 / 75/25 | 60/40 | 65/35 / 70/30 |
| 8,5 | půlstupeň | — | — | 62,5/37,5 / 85/15 | 65/35 | neexistuje |
| 8 | 65/35 / 90/10 | 60/40, rub 80/20 | 65/35 (sport) | 65/35 / 95/5 | 65/35 | 70/30 / 75/25 |
| 7 | 70/30 / 90/10 | 65/35, rub 90/10 | 70/30 (sport) | 70/30 líc | 70/30 | 75/25 / 80/20 |
| 6 | 80/20 / 90/10 | 70/30, rub 95/5 | 75/25 (sport) | 75/25 líc | 75/25 | 80/20 / 80/20 |
| 5 | 85/15 / 90/10 | 75/25, rub 95/5 | — | 80/20 líc | 80/20 | 80/20 / 80/20 |

**Na co si dát pozor:**
- **PSA zpřísnila desítku.** Do 12. 1. 2025 stálo „55/45 to 60/40“ na líci, od 24. 1. 2025 jen „approximately 55/45“ [P2][P3]. Tiskovou zprávu jsem nenašel.
- **PSA má 5% toleranci** na líc u známek 7 a výš: karta 65/35 může dostat 9, když dobře vypadá [P1]. PSA písemně nevylučuje, že platí i pro 10. Model ji proto bere jako měkkou hranici (pravděpodobnost klesá za 55/45 postupně), a ne jako tvrdý řez. Parametr se doladí kalibrací (kap. 7.2).
- **CGC u TCG karet** pod 10 čísla neuvádí. Tabulka pro 9 a níž platí „pro sportovní a nesportovní karty“ [C1]. CGC navíc zrušila dílčí známky a stará 9,5 se ukazuje jako Gem Mint 10 [C2].
- **Beckett** je od prosince 2025 pod Collectors (majitel PSA) [N1]. Nový web z října 2026 má zatím ověřenou jen Pristine 10. Ostatní řádky jsou ze staré stupnice (květen 2026). Jistota střední.
- **PCA** (Francie, levná varianta z `STRATEGIE-SBERATEL.md`): 10+ Collector i 10 Gem Mint chtějí 60/40 líc a 75/25 rub [PC1].
- **Full-art a karty bez okraje:** žádná firma nezveřejňuje postup. PSA kartu bez okraje na jedné straně bere jako špatně oříznutou (MC) [P5].

### 2.3 Vady, které strhávají známku

| Vada | PSA [P1] | BGS [B1] | CGC [C1] | TAG [T1] | SGC [S1] |
|---|---|---|---|---|---|
| Sklad | lehký od 4, sklad 3, několik 2. Podle slovníku PSA strhne 1–5 stupňů [P5] | vlasový 4, malý 3, zřetelný 2 | jeden lehký 4,5 | přes karton 4,5, malé zvlnění na líci 5,5 | velmi lehký „pavoučí“ 5, vlasový 4 |
| Tisková čára | 10 snese „slight printing imperfection“ | 9,5 bez kovových čar, 9 snese jednu slabou | — | 10 snese lehkou čáru, rub i víc čar | 10 žádná, 9 drobná |
| Skvrna | 10 „bez skvrn jakéhokoli druhu“ | drobná na rubu 7 | — | lehká na rubu 6 | — |
| Promáčklina | — | — | — | velmi drobná na líci 7,5 | — |

**Půlstupně a kvalifikátory:**
- **PSA:** půlstupně 1,5 a 2–9, bez 9,5, bez dílčích známek. Od 25. 6. 2024 posílá zdarma „Grader Notes“ (od tarifu Express): vady podle rohů, hran, povrchu a centrování [P6]. Kvalifikátory OC (mimo střed), MC (špatný ořez), ST (skvrna), PD (vada tisku), OF (mimo zaostření) a MK (značka).
- **BGS:** půlstupně a 4 dílčí známky (nový ceník zvlášť „bez dílčích“ a „s dílčími“). Black Label = Pristine 10 ve všech čtyřech dílčích [B4].
- **TAG:** stupnice 100–1000 bodů, do 9 každých 50 bodů půlstupeň (850–899 = 8,5). Mezi 9 a 10 nic. Každá karta má report DIG: rohy, hrany, centrování, povrch, rozměry, počet vad („DINGS“) a snímky se zvětšením až 800× [T1][T3].
- **ACE:** jen celé známky, dílčí známky ano. OC dostane karta, jejíž centrování je o 2 a víc stupňů pod celkovou známkou [A1].

### 2.4 Specifika Pokémon karet

- **Vady celé série.** CGC je posuzuje podle závažnosti s „malou shovívavostí“, příkladem jsou holo „roller lines“ starých karet [C3]. PCA za známé vady edice nestrhává, příkladem je zapuštěná spodní hrana karet z Jungle [PC1]. Data proto potřebují seznam známých vad edic (do budoucna, ručně).
- **Chyba textury** (Charizard GX): CGC ji bere jako běžnou výrobu [C4]. Jistota střední.
- **Stříbrný okraj Scarlet & Violet** je záměr designu. AI ho nesmí hlásit jako „silvering“ (stříbření hran po opotřebení).
- **Bělení hran rubu z výroby** u moderních karet: oficiální postoj firem jsem nenašel, jen blogy.
- **Modrý rub** je u všech karet stejný. Centrování rubu se dá změřit vždy.

### 2.5 Kolik karet dostane 10 (GemRate)

Sdílený podíl „gem“ známek (PSA 10, BGS 9,5 a výš, CGC 10 a výš, SGC 10) podle GemRate k 21. 11. 2026 [G0]:

| Edice | Všechny firmy | PSA | CGC | BGS |
|---|---|---|---|---|
| Prismatic Evolutions (2025) [G1] | 33 % | 31,0 % (321 546 karet) | 43,5 % | 35,6 % |
| Mega Evolution (2025) [G2] | 61 % | 59,6 % (383 295 karet) | 67,1 % | 56,5 % |
| Japonská 151 (2023) [G3] | ~78 % | ~80 % | ~72 % | — |
| Základní edice 1999, PSA celkem [G4] | — | ~11 %, holo Charizard 0,6 % | — | — |

Objem v květnu 2026: PSA 2,07 mil. karet, CGC 641 tis., Beckett 145 tis., TAG 52 tis., SGC 48 tis. [G5].

**Pro náš model:** podíl desítek edice je dobrá výchozí pravděpodobnost (prior). Mezi edicemi se liší víc než dvojnásobně (Prismatic 31 % proti Mega Evolution 60 %). Je ale zkreslený výběrem: lidé posílají hlavně karty, které vypadají dobře. Použije se jen ke kalibraci, ne jako hlavní signál.

## 3. Jak to dělají jiné aplikace

Rešerše z 22. 11. 2026. Údaje o přesnosti jsou **tvrzení výrobců**. Nezávislé srovnání s pravými známkami PSA jsem nenašel u žádného nástroje.

### 3.1 Kalkulačky centrování

| Nástroj | Jak měří | Co umí navíc | Slabiny |
|---|---|---|---|
| **Card Centering Calculator (CCC)**, iOS ([App Store](https://apps.apple.com/app/id6745336791)), nejspíš ten kamarádův | automatický návrh okrajů, pak ruční vodítka se 2 úchyty na hranu, lupa, srovnání perspektivy podle rohů | nejvyšší známka pro PSA, BGS, CGC, SGC a TAG, sdílitelný obrázek „jako slab“, uložené karty | podle recenzí nespolehlivá automatika a rozmazané fotky, jen líc, předplatné 19,99 $ ročně |
| **cardgrade.io/tools/centering** (web) | hrany Sobelem v prohlížeči, tažení čar, šipky po 1 px, lupa | líc i rub, upozorní na horší stranu | bez srovnání perspektivy, jen pokyn „foť rovně“ |
| **CardGrader.AI**, T206 (web) | ruční čáry (vnější červené, vnitřní modré) | tabulka tolerancí PSA, SGC, BGS | ruční, bez perspektivy, rub řeší uživatel sám |
| **PreGrade Ultra / Rectifi**, iOS | homografie na 63 × 88 mm | 7 firem | jen popis z obchodu, 1 sken denně zdarma |

Nejlépe popsaný postup má blog Kiradex ([blakecrosley.com](https://blakecrosley.com/blog/how-card-centering-is-judged)): detekce obdélníku, narovnání na 800 px, 31 řezů na stranu ve středních 30–70 % hrany, hranice při rozdílu barvy nad 38, shoda aspoň 3 z 5 řezů a medián. Full-art strany bez tištěného rámečku autor odmítá měřit. Spočítal i chybu: při ~727 px na šířku karty posune chyba 1 px na obou stranách poměr asi o 1,8 bodu. Grader přitom hodnotí nejhorší místo, ne průměr.

### 3.2 AI předgrading

| Nástroj | Fotky | Výstup | Cena | Poznámka |
|---|---|---|---|---|
| **Ximilar Card Grading API** ([docs](https://docs.ximilar.com/collectibles/card-grading)) | líc a rub, kratší strana ≥ 2 000 px, bez úprav a bez obalu | dílčí známky 1–10, celkově geometrický průměr, líc 70 % a rub 30 %, obrázek s vyznačením, okraje v px, stav slovy eBay/TCGplayer/Cardmarket | kredity, cena neveřejná, 10–20 s | nejlépe zdokumentované, samo přiznává chybu povrchu na příkladu |
| **CardGrade.io** ([how it works](https://cardgrade.io/how-it-works)) | celá karta + volitelně 8 makro snímků rohů | PSA, BGS, CGC, 16 zón, PDF, „confidence“ | 0,20–0,40 $ za kartu, hromadně 50 karet, API | v adrese „92,8 % benchmark“, na stránce žádné číslo |
| **TCGrader** | líc a rub | odhad PSA s odůvodněním | 1,99 $ za kredit | otevřeně používá GPT-4o Vision, bez dílčích známek a jistoty |
| **Card Grading AI (CGA)** | líc a rub s ořezem | 4 dílčí známky, centrování, „Profit Check“ | 7 tokenů denně zdarma, 59,99 $ ročně | recenze: „skoro všemu dá 9,5“ i s bělením a promáčklinou, skutečná PSA 10 dostala 8 |
| **Evo: AI Card Grading** | 2 fotky | pravděpodobnost každé známky, vady vyznačené na obrázku, zisk po poplatcích, žebříček „Grade Plays“ | 11,99–19,99 $ měsíčně | tvrdí, že trénoval na kartách vyndaných ze slabů |
| **PreGradeCards** | fotky | dílčí známky ve stylu PSA | 0,18 $ za kartu | „studie 10 000 karet“ je interní, číslo 89 % neodpovídá jejich tabulce |
| **TAG Grading** ([DIG](https://taggrading.com/pages/dig)) | v laboratoři, fotometrické stereo | report vad se zvětšením až 800×, skóre do 1000 | součást gradingu | spotřebitelskou aplikaci nemá |
| **PSA app, Genamint, AGS, Ludex, Collectr** | — | určení karty, ceny, populace, „Gem Rate“ | — | předgrading stavu nenabízí (AGS jen neprůhledný „instant pre-grade“) |

### 3.3 Co z toho plyne

- **Obecné vision modely přeceňují.** Recenze CGA a tvrzení konkurentů se shodují: model sám od sebe hádá o 1–3 stupně výš a pixely změřit neumí. Proto u nás model jen popisuje vady a známku počítá kód.
- **Fotky rozhodují.** Všichni opakují totéž: bez obalu, kolmo, rozptýlené světlo na centrování, jedno nízké bodové světlo a otáčení karty na škrábance, tmavá matná podložka, karta přes 80 % záběru, 12 Mpx a víc, bez blesku, HDR a vylepšování. Zkreslení objektivu ani video nikdo neřeší.
- **Hromadné hodnocení** existuje jen jako nahrání 50 fotek (CardGrade.io) nebo žebříček ROI (Evo, CGA, PokemonPriceTracker). Plán zásilky s ceníkem služeb, limitem deklarované hodnoty a pravděpodobností známek v jednom jsem nenašel.

## 4. Co uděláme lépe

| Slabina konkurence | Pokelandia |
|---|---|
| Centrování z jednoho rozmazaného snímku, chyba 1–2 body | plné rozlišení (cíl 32 px/mm, minimum 20 px/mm), přímky hran s přesností pod pixel, nejistota „± bodů“ u každého poměru |
| Full-arty nejdou změřit | registrace na oficiální obrázek z katalogu najde tištěný rámeček z celé ilustrace (nikdo z konkurence to nedělá) |
| Rub řeší uživatel sám | rub automaticky: modrý rub je u všech karet stejný, takže jeho centrování i bělení hran se měří spolehlivě a levně |
| Model vymýšlí známku, přeceňuje | model hlásí vady ve výřezech v plném rozlišení, známku spočítá kód z tabulek firem |
| Jedno číslo bez jistoty | rozdělení pravděpodobnosti pro každou firmu, centrování jako tvrdý strop, seznam toho, co fotky neukázaly |
| Špatná fotka = špatný výsledek | kontroly snímku před odesláním a cílené „dofoť tenhle roh“ |
| Holo vzor nebo textura vypadá jako škrábanec | porovnání se šablonou a dvou šikmých snímků: škrábanec je na kartě na stejném místě, odlesk se posouvá |
| Výsledek visí ve vzduchu | report u kusu ve sbírce, navržený stav kusu, kalkulačka, ceník služeb, plán zásilky, pozdější certifikát PSA pro kalibraci |
| Přesnost jen jako marketing | veřejná shoda s vrácenými známkami (přesně, ±1, Brierovo skóre), až bude aspoň 50 dvojic |
| Předplatné za centrování | centrování a ruční editor zdarma a bez limitu, limit jen na AI |

Nápad na později: **video při naklápění** pod jedním světlem. Aplikace vybere nejlepší snímky a složí odlesky, takže vyniknou škrábance. Žádná aplikace to zatím nedělá.

## 5. Uživatelský průběh

### 5.1 Kde se grading otevírá

- **Výsledek skeneru** (`public/pack.js`, formulář `scan-add`): vedle „Přidat do sbírky“ tlačítko **AI grading**. Karta i tisk jsou známé a fotka ze skeneru se použije jako první náhled (na měření nestačí, viz 6.1).
- **Detail kusu** (`copies`): „Ohodnotit stav“. Report se uloží k tomu kusu.
- **Grading** (sekce `#grades`): nová záložka **AI grading** se seznamem reportů a tlačítkem **Gradovat více karet** (kap. 5.6).

### 5.2 Průvodce focením

Každý krok má v kameře obrys karty, krátký pokyn a živé kontroly (5.3). Spoušť se uvolní, až snímek projde. Kdo nechce fotit v aplikaci, nahraje fotky z fotoaparátu telefonu.

| Krok | Snímek | Povinný | K čemu |
|---|---|---|---|
| 1 | Líc kolmo shora, karta celá v rámečku, bez obalu, na tmavé matné podložce | ano | centrování líce, rohy, hrany, celkový stav |
| 2 | Rub kolmo shora | ano | centrování rubu, bělení hran a rohů (na modrém rubu je nejvidět) |
| 3 | Líc nakloněný asi o 30–45° proti světlu, naklopený přes vodorovnou osu | u holo, reverse, full-art a texturovaných karet ano, jinak doporučený | škrábance, tiskové čáry, promáčkliny, sklad, otisky |
| 4 | Líc nakloněný přes svislou osu | jako 3 | škrábance v druhém směru (světlo je zvýrazní jen napříč) |
| 5 | Rub nakloněný | ne | promáčkliny a vlnění rubu |
| 6+ | Detail na vyžádání: roh, úsek hrany, místo na povrchu | jen když o něj výsledek požádá | potvrzení podezřelé vady |

Pokyny v aplikaci, krátce a s obrázkem:
- Vyndej kartu z obalu a toploaderu. Obal odráží světlo a zakryje hrany.
- Rozptýlené světlo (okno, stropní světlo), žádný blesk u kolmých snímků. U šikmých snímků naopak jedno bodové světlo (lampa), aby škrábance vystoupily.
- Telefon drž rovnoběžně s kartou, asi 25–30 cm nad ní, se zoomem 2×. Zblízka širokým objektivem se hrany karty prohnou (soudkovité zkreslení) a centrování by vyšlo špatně.
- Otři kartu mikrovláknem. Otisk prstu vypadá jako vada povrchu.

### 5.3 Kontrola snímku v telefonu (před odesláním)

Každá kontrola má práh a srozumitelnou hlášku. Snímek, který neprojde, se nepošle a nespotřebuje limit AI.

| Kontrola | Jak | Hláška |
|---|---|---|
| Karta nalezena | 4 hrany, poměr stran blízko 63 : 88 | „Nevidím celou kartu.“ |
| Rozlišení | po narovnání aspoň 1 760 px na delší straně (20 px/mm), cíl 2 816 px (32 px/mm) | „Přibliž telefon nebo použij zoom 2×.“ |
| Kolmost | rozdíl délek protilehlých hran do 3 % | „Drž telefon rovnoběžně s kartou.“ |
| Rovné hrany | odchylka bodů hrany od přímky (zkreslení objektivu, prohnutá karta) | „Oddal telefon a použij zoom.“ |
| Ostrost | rozptyl Laplaceova operátoru v pásu u hran | „Snímek je rozmazaný.“ |
| Odlesk | podíl přepálených pixelů, zvlášť pro rohy, hrany a plochu | „Odlesk zakrývá levý horní roh.“ |
| Expozice | histogram karty | „Málo světla.“ |
| Pozadí | kontrast karty a podložky na obvodu | „Polož kartu na tmavou podložku.“ |
| Obal | dvojitý obrys nebo lesklý pás podél hran | „Vypadá to na obal. Vyndej kartu.“ |

### 5.4 Výsledek

- **Nahoře karta s měřením.** Narovnaný líc (přepínač Líc / Rub / Šikmo) s vnějšími a vnitřními čarami. Nad každým okrajem milimetry, nad kartou poměry „L/P 52/48 · H/D 56/44“. Barva podle nejlepší dosažitelné známky: zelená 10, jantarová 9, červená 8 a níž. Vady jako špendlíky v místě nálezu, po klepnutí výřez a popis.
- **Skóre Pokelandie** 1–10 po půl bodu a čtyři dílčí známky: centrování, rohy, hrany, povrch. Vedle nejistota a datum.
- **Odhad pro firmy** v tabulce: PSA, BGS, CGC, TAG, ACE. U každé nejvyšší známka, kterou centrování dovolí, a rozdělení pravděpodobnosti známky. U PSA i hlavní důvod („rub 78/22 překračuje 75/25 pro PSA 10“).
- **Potenciál gradingu**: Top kandidát / Stojí za zvážení / Spíš ne / Neposílat. Tlačítko „Spočítat, jestli se vyplatí“ otevře kalkulačku se šancí na 10 a s cenou raw karty z katalogu.
- **Uložit ke kusu** (report a navržený stav kusu MT/NM/EX, který uživatel potvrdí).
- Pod tím drobně: „Odhad Pokelandie, ne známka grading firmy. S PSA, BGS, CGC, TAG ani ACE nejsme spojeni.“

### 5.5 Dofocení

Výsledek může mít stav **Potřebuju lepší fotku**. Na miniatuře karty zvýrazní místo a řekne proč a jak:
- „Pravý dolní roh rubu je v odlesku. Vyfoť ho znovu, světlo z jiné strany.“
- „Centrování líce je 55,4/44,6 ± 1,1, těsně u hranice PSA 10. Vyfoť líc ostřeji, nebo dolaď čáry.“
- „U horní hrany líce možná škrábanec. Vyfoť toto místo zblízka a šikmo proti světlu.“

Dofocení přepočítá jen dotčenou oblast. Jeden report má nejvýš 3 kola dofocení, další už ukáže výsledek s vyšší nejistotou.

### 5.6 Gradování více karet

- **Výběr:** edice (vlastněné karty), album, filtr (cena od, vzácnost) nebo „skenovat postupně“ (každou kartu nejdřív určí skener).
- **Rychlé focení:** líc, otočit, rub, případně šikmo. Spoušť se zmáčkne sama, když snímek projde kontrolou. Karta se nahraje hned a fronta běží na serveru, telefon nemusí zůstat otevřený.
- **Centrování** je hotové hned, AI části postupně podle limitu. Kdo limit vyčerpá, vidí „pokračuje za 23 min“.
- **Tabulka výsledků:** karta, centrování líc/rub, dílčí známky, skóre, šance na PSA 10, cena raw, očekávaný zisk, potenciál. Řazení a výběr.
- **Plán zásilky:** pro vybrané karty a službu z ceníku (`data/grading-prices.json`) ukáže limity deklarované hodnoty, minimální počet karet, celkovou cenu a očekávanou hodnotu. Export seznamu pro formulář PSA (CSV). Navazuje na hromadný grading do Frankfurtu z `MONETIZACE.md` (#16).

## 6. Technické řešení

### 6.1 Rozlišení a fotoaparát

Karta má 63 × 88 mm. Při 20 px/mm (1 760 px na výšku) má okraj kolem 3 mm asi 60 px a chyba 1 px na jedné čáře posune poměr o necelý procentní bod. Dnešní skener bere snímek z videa 1920 × 1080 a ořez karty má kolem 1 000 px (11 px/mm), tam 1 px znamená asi 1,5 bodu. Pro hranici PSA 10 (55/45) to nestačí.

**Cíl 32 px/mm** (narovnaná karta 2 016 × 2 816 px, Ximilar chce kratší stranu aspoň 2 000 px), **minimum 20 px/mm**. Telefon s 12 Mpx (4 032 × 3 024) to splní, když karta zabírá aspoň 80 % záběru. Měří se v telefonu na plném rozlišení, na server jde zmenšená kopie.

- **Android Chrome:** `ImageCapture.takePhoto()` dá plné rozlišení senzoru (typicky 12 Mpx).
- **iOS Safari:** `ImageCapture` nemá. Použije se `<input type="file" accept="image/*" capture="environment">`, který otevře systémový fotoaparát s plným rozlišením. Kontroly z 5.3 proběhnou až po vyfocení, se stejnými hláškami.
- **Nahrání z galerie** vždy (vlastní fotky, foto přes lupu, ze stativu).
- Snímek se zpracuje v telefonu. Na server jde jen narovnaná karta (1 760 px), výřezy pro AI a naměřená data.

### 6.2 Narovnání karty

1. Najít obrys karty. Detektor už je v `public/live-scan.js` (hrany → uzavřené tvary → obdélník 63 : 88), pro grading se zpřesní.
2. Na každé hraně proložit přímku body ze středních 80 % délky. Zaoblené rohy se tak nepočítají a průsečíky přímek dají „ostré“ rohy. Body hrany se hledají s přesností pod pixel podle gradientu napříč hranou.
3. Homografie na kanonický obraz v rozlišení, které fotka unese (32 px/mm = 2 016 × 2 816 px, nejméně 20 px/mm). Zbytková odchylka bodů od přímek je míra zkreslení (kontrola „Rovné hrany“).
4. Úhel natočení vnitřního rámečku vůči hraně se počítá zvlášť. Velký úhel je „diamond cut“, tedy šikmý ořez, a grading firmy ho trestají.

Knihovna: **OpenCV.js**, hostovaná u nás (`public/assets/vendor/`, licence Apache 2.0, kolem 10 MB WASM). Načte se jen při otevření gradingu a service worker si ji uloží. Pro registraci obrazu (6.3 B) a přesné hrany ušetří týdny práce oproti vlastnímu kódu.

### 6.3 Centrování

Výsledek centrování jsou čtyři šířky okrajů v mm pro líc i rub. Z nich se počítá L/P = L / (L + P) a H/D stejně. Do tabulky firmy jde vždy horší strana: 45/55 se hodnotí jako 55/45.

**A. Profil okraje (základ, všechny karty).** Podél každé strany 60 kolmých řezů přes pás 0–8 mm od hrany. Barva okraje = medián 0,5–1,5 mm od hrany. Vnitřní hrana = první trvalá změna barvy (vzdálenost v Lab) a gradientu. Z výsledků řezů se proloží přímka, odlehlé řezy (text, energie přes okraj, poškození) vypadnou. Rozptyl řezů dá nejistotu.

**B. Šablona z katalogu (přesnější, karta je známá).** Oficiální obrázek tisku (`public/assets/card-fronts`, kolem 734 × 1024 px) se jednou změří metodou A, uloží se poloha jeho vnitřního rámečku. Fotka se na šablonu přiloží registrací obrazu: shoda bodů ORB nebo AKAZE uvnitř ilustrace, RANSAC homografie a doladění metodou ECC. Rámeček šablony se pak promítne do fotky. Vzdálenost od skutečné hrany karty dá okraje. Ilustrace je velká a plná detailů, poloha rámečku tak vyjde přesněji než z jednoho přechodu barvy. Funguje i u full-artů a karet se slabým kontrastem okraje.
- Rub má jednu šablonu pro mezinárodní karty a jednu pro japonské.
- A a B se porovnají. Rozdíl nad 0,15 mm = nejistý výsledek, aplikace nabídne ruční doladění.
- Šablona nesmí rozhodovat sama, když registrace selže (málo shod, jiný tisk). Pak platí A.

**C. Ruční editor (jako kalkulačka centrování).** Narovnaná karta s osmi čarami: 4 vnější hrany a 4 vnitřní rámeček. Automatické polohy jsou předvyplněné. Při tažení se ukáže lupa 4× v místě čáry. Šipky posouvají o 0,05 mm, poměry se přepočítávají živě. Ruční úprava se v reportu označí. Editor funguje i bez AI a bez přihlášení.

**Zvláštní případy:**
- Karty bez okraje (některé japonské promo a „borderless“ tisky): poměr okrajů nejde změřit. Výsledek řekne „centrování podle okraje nelze“ a použije jen rub.
- Karta v toploaderu nebo slabu: měřit jde (odlesky, tloušťka plastu), ale výsledek se označí jako orientační.

### 6.4 Rohy a hrany

**Pixelové metriky (bez AI, v telefonu):**
- **Bělení rubu:** v pásu 0–1,2 mm od hrany se počítají pixely, které se od modré okraje posunuly k bílé (vyšší světlost, nižší sytost). Výstup: délka bělení na každé hraně v mm a počet míst. Na rubu Pokémon karet je to nejspolehlivější znak opotřebení.
- **Rohy:** výřez 5 × 5 mm. Plocha bělení a tvar zaoblení proti ideálnímu poloměru (otlučený roh má zploštělý nebo zubatý oblouk).
- **Líc:** totéž proti barvě okraje líce (žlutá, stříbrná, černá). U žluté je bělení méně vidět, proto váží víc rub.

**AI (server, Ollama Cloud):** dostane 8 výřezů rohů (líc i rub, 10 × 10 mm v původním rozlišení, při 32 px/mm 320 × 320 px, nic se nezvětšuje) a 8 pásů hran. Makro snímky z dofocení (kap. 5.5) mají rozlišení vyšší a nahradí výřez z celé karty. Ke každému vrátí stav, vady s polohou, závažnost 0–3 a jistotu, případně „nejde posoudit“ (odlesk, rozmazání). Pixelová metrika a AI se kříží: když se neshodnou, rozhoduje dofocení detailu.

### 6.5 Povrch

Povrch posuzuje AI ze snímku kolmo a ze šikmých snímků 3 a 4. Hledá škrábance (holo i mimo holo), tiskové čáry (časté u moderních SV a ME karet), promáčkliny a vlnění, sklad, skvrny, otisky a vady potisku. U každé vady vrátí polohu v souřadnicích narovnané karty (0–1), typ, závažnost a jistotu. Polohy se zobrazí jako špendlíky.

Šikmý snímek se pro AI narovná na stejnou kartu (homografie), aby polohy seděly. Fotky pod úhlem se nepoužívají k centrování.

### 6.6 Skóre a odhad pro firmy

**Dílčí známky 1–10 po 0,5** (centrování, rohy, hrany, povrch) z naměřených hodnot a z vad podle pevné tabulky (rubriky) v `public/v2-grade-standards.js`. Ne podle „pocitu“ modelu: model hlásí vady, známku počítá kód.

**Skóre Pokelandie** = průměr dílčích známek, nejvýš o 1 vyšší než nejnižší dílčí (pravidlo ACE), zaokrouhleno dolů na 0,5. Nejhorší vlastnost tak táhne dolů, jako u skutečného gradingu (kap. 2.1).

**Odhad pro firmy** se počítá zvlášť pro každou firmu z jejích tabulek a pravidel (kap. 2):
- **Centrování:** nejvyšší známka podle tabulky firmy, zvlášť líc a rub, vždy horší směr. Naměřená hodnota má nejistotu (normální rozdělení), takže výsledkem je pravděpodobnost, že karta je pod každou hranicí. U PSA je hranice měkká: tolerance 5 % pro 7 a výš a nejasnost u 10 se modelují postupným poklesem za hranicí (parametr z kalibrace).
- **Vady:** každý typ a závažnost vady má v tabulce „strop“ pro každou firmu (např. lehký sklad = nejvýš 4 u PSA, 4,5 u CGC). Pravděpodobnost vady = jistota modelu.
- **Pravidla celkové známky:** BGS 9,5 chce tři dílčí 9,5 a čtvrtou aspoň 9, celkově jen výjimečně o víc než 2 nad nejnižší dílčí. ACE nejvýš o 1 nad nejnižší dílčí. PSA, CGC, SGC a TAG dílčí známky na štítku nemají, model pro ně bere nejnižší strop z centrování a vad.
- **Výchozí pravděpodobnost** z podílu desítek edice (GemRate, kap. 2.5), slabě vážená, jen když je pro edici známá.
- **Kvalifikátory:** varování „riziko OC“ (centrování výrazně horší než zbytek karty) a „riziko MC“ (šikmý ořez, chybějící okraj).
- **Simulace** (Monte Carlo, 2 000 průchodů v telefonu) dá rozdělení známky: P(10), P(9), P(8), P(≤ 7). U BGS, CGC, TAG a SGC i P(Pristine).

**Tabulky** (v G0 nakonec jako modul `public/v2-grade-standards.js`, kvůli offline měření; tvar jako níže: verze, datum ověření, zdroje, jistota u každého řádku):

```json
{
  "version": "2026-11-22",
  "companies": [{
    "id": "psa", "name": "PSA", "grades": [10, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5],
    "centering": [
      { "grade": 10, "front": 55, "back": 75, "soft": true, "source": "P1", "confidence": "high" },
      { "grade": 9, "front": 60, "back": 90, "source": "P1" }
    ],
    "leeway": { "front": 5, "from_grade": 7, "applies_to_10": "unknown" },
    "defect_caps": { "crease_light": 4, "crease": 3, "stain": 9 },
    "overall": "min_cap", "subgrades": false, "qualifiers": ["OC", "MC", "ST", "PD", "OF", "MK"]
  }],
  "rubrics": { "corners": [ { "subgrade": 10, "max_severity": 0, "max_count": 0 } ] },
  "known_set_defects": []
}
```

Čísla v příkladu jsou jen ukázka tvaru. Úplné hodnoty se převezmou z kap. 2 a testy ověří, že každý řádek má zdroj.

**Potenciál gradingu:**
- Top kandidát: P(PSA 10) ≥ 50 % a kalkulačka vychází kladně.
- Stojí za zvážení: P(10) 25–50 % nebo P(≥ 9) ≥ 70 % u dražší karty.
- Spíš ne: jinak.
- Neposílat: centrování nebo vada omezí známku na 8 a níž.

Bez ceny karty se ukáže jen stav. Cenu gradované karty zadává uživatel jako dnes (pole „Cena v 10“). Zdroj prodaných slabů je samostatný úkol (kap. 9).

### 6.7 Prompty pro AI (náčrt)

Anglicky jako u skeneru (`server/scan-ai.mjs`). Odpověď je jen JSON, server ho vytáhne tolerantně (`extractJson`) a ověří proti schématu.

**Rohy a hrany.** System: „You are a strict trading-card condition inspector. You describe only defects that are visible in the image. If glare, blur or the crop hides the area, say so instead of guessing. Reply with one JSON object.“ User (výřezy v `images`, v pevném pořadí s popiskem):

```
Image k is the {front|back} {top-left|…} corner of a Pokémon card, {10 × 10} mm, about {32} px/mm.
For each image return:
{ "id": "...", "assessable": true|false, "reason": "glare"|"blur"|"cropped"|null,
  "defects": [ { "type": "whitening"|"ding"|"soft_corner"|"bend"|"chip"|"rough_cut"|"silvering"|"other",
                 "severity": 0..3, "x": 0..1, "y": 0..1, "confidence": 0..1, "evidence": "short text" } ] }
Severity: 0 = only under magnification, 1 = visible at close look, 2 = visible at arm's length, 3 = structural (bend, missing paper).
```

**Povrch.** Stejný tón. Obrázky: kolmý líc, šikmý vodorovně, šikmý svisle, narovnané na stejnou geometrii. Typy vad: `scratch`, `holo_scratch`, `print_line`, `dent`, `crease`, `wave`, `stain`, `fingerprint`, `ink_defect`. Model musí rozlišit odlesk světla od škrábance: škrábanec je na stejném místě karty na obou šikmých snímcích.

Výběr modelu rozhodne měření (kap. 7.3). Kandidáti z Ollama Cloud s obrázky: `kimi-k3`, `mistral-large-4`, `gemma4:31b`, `glm-5.3-flash`. U skeneru jen `mistral-large-4` uviděl drobný podpis, pro jemné vady může být nejlepší i přes pomalost.

### 6.8 Data, rozhraní a soubory

**Nová migrace** (další volné číslo v `server/migrations.mjs`, jen přidává tabulky):

```sql
CREATE TABLE IF NOT EXISTS grade_reports(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  printing_id TEXT NOT NULL,
  copy_id INTEGER,                    -- kus ve sbírce, když je znám
  batch_id INTEGER,                   -- gradování více karet
  status TEXT NOT NULL,               -- draft|measured|queued|ai_running|needs_photos|done|failed
  centering TEXT,                     -- JSON: mm, poměry, nejistota, metoda A/B, ruční úprava
  metrics TEXT,                       -- JSON: bělení, rohy, kvalita snímků
  ai TEXT,                            -- JSON: vady z AI, modely, časy
  score TEXT,                         -- JSON: dílčí známky, skóre, odhady pro firmy, potenciál
  requests TEXT,                      -- JSON: žádosti o dofocení
  standards TEXT NOT NULL,            -- verze grading-standards.json
  grade_id INTEGER,                   -- pozdější skutečný certifikát (kalibrace)
  created TEXT DEFAULT CURRENT_TIMESTAMP,
  updated TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS grade_photos(
  id INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                 -- front|back|front_tilt_h|front_tilt_v|back_tilt|detail
  mime TEXT NOT NULL,
  bytes BLOB NOT NULL,                -- narovnaná karta nebo výřez, ne původní fotka
  quality TEXT,                       -- JSON z kontrol 5.3
  keep INTEGER DEFAULT 0,             -- 0 = smazat po vyhodnocení (šikmé snímky)
  created TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS grade_batches(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT, source TEXT,
  created TEXT DEFAULT CURRENT_TIMESTAMP
);
```

Hodinový limit AI využije stávající `api_quota` se scope `grade:<user>` a klíčem hodiny místo dne.

**Rozhraní** (`server/v2/grade-ai.mjs`, registrace přes `register` jako `grading.mjs`):
- `POST /api/v2/grade-report` založí report (tisk, kus) a uloží měření z telefonu.
- `POST /api/v2/grade-photo` nahraje narovnaný snímek nebo výřez.
- `POST /api/v2/grade-analyze` zařadí AI vyhodnocení (kontrola limitu, fronta).
- `GET /api/v2/grade-report?id=` stav a výsledek. `GET /api/v2/grade-reports` seznam.
- `POST /api/v2/grade-batch`, `GET /api/v2/grade-batch?id=` gradování více karet.
- `GET /api/v2/grade-standards` tabulky firem (nebo statický soubor).

**Soubory:**
- Nové: `public/v2-grade-standards.js` (tabulky firem se zdroji a datem ověření, rubriky vad a čistá matematika: poměr → známka, skóre, simulace; běží v prohlížeči i v testech), `public/v2-grade-cv.js` (narovnání, okraje, bělení, kontroly snímku), `public/v2-grade-capture.js` (průvodce focením), `public/v2-grade-ai.js` (obrazovky), `server/v2/grade-ai.mjs`, `server/ollama.mjs` (společné `chat` a `extractJson` vytažené ze `scan-ai.mjs`), `tests/grade-ai.test.mjs`, `research/grade-eval/`.
- Sdílené, jen malé ohraničené bloky: `public/pack.js` (tlačítko ve výsledku skeneru, soubor teď mění session skeneru), `public/v2.js` (obrazovka v LAYOUT), `public/sw.js` (nové moduly v seznamu shellu, kontroluje `check-release`), `server/migrations.mjs`, `server/scan-ai.mjs` (jen přesun `chat`/`extractJson`).

### 6.9 Limity a náklady

Limit se počítá na **kartu** (jeden report s AI), ne na jednotlivá volání. Jedna karta znamená 2–4 volání modelu (rohy a hrany líce, totéž rubu, povrch, případně dofocení).

| Kdo | Centrování a pixelové metriky | AI vyhodnocení |
|---|---|---|
| Nepřihlášený | neomezeně, jen v telefonu, bez uložení | ne |
| Přihlášený | neomezeně, s uložením | 3 karty denně |
| Člen | neomezeně | 30 karet za hodinu, 100 denně |
| Celá aplikace | — | denní strop (proměnná `POKELANDIA_GRADE_AI_DAILY`), pak fronta čeká na další den |

Čísla jsou výchozí návrh, nastaví se proměnnými a navážou na `MONETIZACE.md`. Dofocení v rámci reportu limit nečerpá. Fronta více karet nejvýš 60 karet najednou na uživatele. Cenu Ollama Cloud za volání s obrázky je potřeba ověřit na skutečném účtu (počet volání a čas na kartu se změří v kap. 7.3).

### 6.10 Úložiště a soukromí

- Disk VPS je zaplněný z 92 % (`MIGRACE-WORKERY-ZADANI.md`). Proto se neukládají původní fotky. Uloží se narovnaný líc a rub (WebP, 1 000 px, kolem 120 kB) a výřezy nalezených vad (kolem 30 kB). Šikmé snímky se smažou po vyhodnocení. Report tak zabere kolem 0,3–0,5 MB.
- Strop na uživatele 50 MB reportů, nejstarší reporty bez kusu se mažou první.
- Fotka odchází do Ollama Cloud jen při AI vyhodnocení. Ollama uvádí zero data retention. AI jde v nastavení vypnout, centrování funguje dál.
- Sdílený report (např. ve Výměnách) ukáže naměřené hodnoty, skóre a značku „ručně upraveno ano/ne“. Fotky jen se souhlasem.

## 7. Přesnost a ověření

### 7.1 Centrování

- **Syntetická sada:** z oficiálních obrázků vyrobit „fotky“ se známým posunem tisku (0–4 mm), perspektivou, rozmazáním, šumem, JPEG a odleskem. Známe přesnou odpověď, takže změříme chybu metod A a B. Cíl: medián chyby do 0,5 procentního bodu, 95 % případů do 1,5 bodu.
- **Skutečné karty:** 20–30 karet změřených kamarádovou kalkulačkou centrování a ručně pod lupou. Porovnat s automatikou bez ručního zásahu.
- **Odolnost:** stejná karta vyfocená 5× různými telefony a světly. Rozptyl výsledků má být menší než nejistota, kterou aplikace ukazuje.

### 7.2 Známka

- **Pravdivá data:** reporty, ke kterým uživatel později uloží skutečný certifikát (`grade_reports.grade_id`). Ověření PSA přes API už existuje. Ve vlastní sbírce se dají vyfotit karty před odesláním.
- **PSA Grader Notes** (zdarma od tarifu Express, kap. 2.3) říkají, co grader na kartě viděl, podle rohů, hran, povrchu a centrování. Když je uživatel do reportu přepíše, porovnáme nejen známku, ale i jednotlivé nalezené vady.
- **Metriky:** shoda přesná a ±1 stupeň, kalibrace P(10) (Brierovo skóre, graf „říkali jsme 40 %, vyšlo 38 %“). Přesnost se v aplikaci zveřejní až od 50 dvojic.
- Dokud dat není dost, výsledek se jmenuje „odhad“ a ukazuje rozdělení, ne jednu známku.

### 7.3 Výběr modelu

`research/grade-eval/` podle `research/scan-ml/scan-eval.cjs`: sada výřezů rohů, hran a povrchu s ručně označenými vadami (zdravé i poškozené). Pro každý model přesnost nalezení vady, falešné poplachy, čas a počet volání na kartu. Výchozí model se vybere z naměřených čísel, ne z popisu.

## 8. Fáze

| Fáze | Obsah | AI | Výsledek pro uživatele |
|---|---|---|---|
| **G0** ✅ | `public/v2-grade-standards.js`, testy tabulek | ne | (základ pro další fáze) |
| **G1** ✅ | Měřič centrování: focení v plném rozlišení nebo nahrání, narovnání, metoda A, ruční editor 8 čar s lupou, líc i rub, porovnání s tabulkami firem, uložení reportu. Tlačítko ve skeneru a v detailu kusu. | ne | kamarádova kalkulačka, ale s automatickými čarami, rubem a nejistotou, rovnou u karty ve sbírce |
| **G2** ✅ | Průvodce focením, kontroly snímku (5.3), šikmé snímky, dofocení podle kvality | ne | spolehlivé fotky, méně opakování |
| **G3** ✅ | AI rohy, hrany a povrch, pixelové bělení, dílčí známky, skóre Pokelandie, odhad pro firmy, špendlíky vad, dofocení podle AI, limity | ano | AI grading jedné karty |
| **G4** ✅ | Šablona z katalogu (metoda B), křížová kontrola A/B, šablony rubu EN/JP, full-arty | ne | přesnější centrování u těžkých karet |
| **G5** ✅ | Potenciál gradingu, napojení na kalkulačku a ceník, plán zásilky, export CSV | ne | „co poslat a za kolik“ |
| **G6** ✅ | Gradování více karet: výběr edice nebo alba, rychlé focení, fronta na serveru, tabulka výsledků | ano | gradování celé sady |
| **G7** ✅ | Kalibrace na skutečných certifikátech, benchmark modelů, zveřejněná přesnost | — | důvěryhodné procento shody |

G1 a G2 nepotřebují AI ani klíč a dají se nasadit samostatně. Pořadí G4 a G3 jde prohodit, pokud se ukáže, že metoda A u full-artů nestačí.

## 9. Otevřené otázky

1. **Šikmé snímky:** povinné u všech karet, nebo jen u holo, reverse a full-art (návrh: jen u nich, jinak doporučené)?
2. **Limity:** jsou čísla v 6.9 rozumná, a má AI grading být jen pro členy?
3. **Fotky:** mazat šikmé snímky po vyhodnocení (návrh), nebo je nechat uživateli k reportu?
4. **Firmy v odhadu:** PSA, BGS, CGC, TAG a ACE (návrh), nebo i SGC a PCA? Tabulky máme pro všech sedm. Pro uživatele z ČR dává smysl PSA (Frankfurt), CGC (Mnichov), PCA a ACE, které už jsou v ceníku kalkulačky.
5. **Ceny slabů:** dál ručně, nebo hledat zdroj prodaných gradovaných karet (placená API typu PriceCharting, prodané aukce)? Bez něj potenciál počítá jen se stavem a s cenou zadanou ručně.
6. **Sdílení reportu:** má report jít připojit k nabídce ve Výměnách jako důkaz stavu?

## 10. Zdroje

Ověřeno 22. 11. 2026. psacard.com, gosgc.com a beckett.com blokují automatické stahování. PSA byla přečtena v prohlížeči, SGC a Beckett přes Wayback Machine.

**Grading firmy**
- [P1] PSA grading standards: https://www.psacard.com/gradingstandards
- [P2] PSA, stav 12. 1. 2025: https://web.archive.org/web/20250112215218/https://www.psacard.com/gradingstandards
- [P3] PSA, stav 24. 1. 2025: https://web.archive.org/web/20250124105846/https://www.psacard.com/gradingstandards
- [P4] PSA, měření šikmých karet: https://www.psacard.com/Articles/ArticleView/4599/taking-my-hacks-crucial-grading-tips
- [P5] PSA slovník: https://www.psacard.com/resources/lingo
- [P6] PSA Grader Notes: https://www.psacard.com/articles/articleview/11063/grader-notes-for-greater-clarity
- [B1] Beckett stupnice (5/2026): https://web.archive.org/web/20260503161916/https://www.beckett.com/grading/scale
- [B2] Beckett FAQ: https://web.archive.org/web/20250326181354/https://www.beckett.com/grading/faq
- [B3] Beckett nový web (10/2026): https://web.archive.org/web/20261029043743/https://beckett.com/grading
- [B4] Beckett, Black Label: https://www.beckett.com/news/walking-bgs-process/
- [C1] CGC stupnice: https://www.cgccards.com/card-grading/grading-scale/
- [C2] CGC, sloučení a konec dílčích známek: https://cgccards.com/about/help-center-faqs/about-cgc-cards/cgc-cards-merger
- [C3] CGC, výrobní vady TCG: https://www.cgcgrading.com/news/articles/tcg-production-defects-4TYcIT1qjhR0fXECP5oSaO/
- [C4] CGC, chyby textury: https://www.cgcgrading.com/news/articles/cgc-texture-error-guide-tCB7yW8NMNf59z4Rf0LQL/
- [T1] TAG stupnice: https://taggrading.com/pages/scale
- [T2] TAG Pristine: https://help.taggrading.com/en/articles/10573667-how-do-i-get-a-pristine-10-grade
- [T3] TAG DIG report: https://taggrading.com/dig
- [S1] SGC stupnice (9/2026): https://web.archive.org/web/20260910154303/https://gosgc.com/card-grading/scale
- [A1] ACE stupnice: https://acegrading.com/grading-scale
- [A2] ACE reporty: https://acegrading.com/grading-reports
- [PC1] PCA: https://pcagrade.com/en/ressources
- [N1] Collectors kupuje Beckett: https://www.espn.com/espn/story/_/id/47319181/psa-parent-company-buys-card-grading-rival-beckett

**Statistiky**
- [G0] GemRate FAQ: https://www.gemrate.com/faq
- [G1] Prismatic Evolutions: https://www.gemrate.com/universal-pop-report/de2c5142cb800f95b7398d6b702eab579507bc66-2025%20Pokemon%20Scarlet%20and%20Violet%20Prismatic%20Evolutions-TCG
- [G2] Mega Evolution: https://www.gemrate.com/universal-pop-report/5d7b0a1b7561f461c33285d87398188ef3b69978-2025%20Pokemon%20Mega%20Evolution-TCG
- [G3] Japonská 151: https://www.gemrate.com/universal-pop-report/97a0f45badafc9653455427b931fa150330a1f30-2023%20Pokemon%20Japanese%20Card%20151-TCG
- [G4] Základní edice 1999: https://www.gemrate.com/item-details?grader=psa&year=1999&category=tcg-cards&set_name=Pokemon+Game
- [G5] GemRate, květen 2026: https://www.gemrate.com/may-2026-recap

**Aplikace a postupy**
- Card Centering Calculator: https://apps.apple.com/app/id6745336791
- cardgrade.io centrování: https://cardgrade.io/tools/centering · jak funguje: https://cardgrade.io/how-it-works
- CardGrader.AI: https://cardgrader.ai/centering-calculator
- T206 kalkulačka: https://t206cards.com/collector-tools/centering-calculator/
- Ximilar Card Grading: https://docs.ximilar.com/collectibles/card-grading
- TCGrader: https://apps.apple.com/us/app/tcgrader/id6754809465
- Card Grading AI: https://apps.apple.com/us/app/id6752859834
- Evo: AI Card Grading: https://apps.apple.com/app/id6771628730
- PreGradeCards studie: https://pregradecards.com/research/ai-accuracy-study
- AGS Collector: https://apps.apple.com/in/app/ags-collector/id1568569989
- Kiradex, jak se měří centrování: https://blakecrosley.com/blog/how-card-centering-is-judged
- Fotometrické stereo telefonem: https://arxiv.org/abs/2502.05055

**Neověřeno:** zbytek nové stupnice Beckett (9,5 a níž), zda tolerance PSA 5 % platí i pro 10, oficiální postup pro full-art a karty bez okraje, čísla CGC pro TCG pod 10, postoj firem k bělení z výroby, cena Ximilar a Ollama Cloud za volání s obrázky, skutečná přesnost všech konkurenčních aplikací.
