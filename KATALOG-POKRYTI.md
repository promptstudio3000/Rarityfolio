# Pokelandia · pokrytí katalogu všech anglických karet

Stav k 22. 11. 2026. Data jsou sestavená v `data/` a `public/assets/`. Nic není nasazené ani commitnuté. Postup sestavení a licence popisuje [ZDROJE.md](ZDROJE.md).

## Výsledek

| | Před (v1 + doplněk TCG Collector) | Po | Změna |
| --- | ---: | ---: | ---: |
| Edice a podedice | 69 | 273 | +204 |
| Karty | 9 839 | 22 929 | +13 090 |
| Doložené tisky | 17 879 | 42 083 | +24 204 |
| Sealed produkty | 225 | 2 559 | +2 334 |
| Produkty s doloženým obsahem | 225 | 426 | +201 |
| Karty s místním obrázkem | 9 839 | 22 925 | +13 086 |
| Lokální loga edic | 69 | 213 | +144 |
| Tisky s tržní cenou | 11 413 | 30 763 | +19 350 |
| Produkty s tržní cenou | 33 | 1 741 | +1 708 |
| Otevřené ruční kontroly | 285 | 769 | +484 |
| Karty bez doloženého tisku (katalog, kontrola „unknown“) | 73 | 15 | −58 |
| Karty bez jakéhokoli tisku v DB (včetně doplňku TCG Collector) | — | 57 | |

Nové edice pocházejí ze dvou zdrojů. TCGdex přidal 146 edic (všechny fyzické série od Base Setu, 11 784 karet). CardCorpus přidal 67 edic, které TCGdex nemá (1 306 karet a 1 359 tisků). Jde o balíčky World Championships 2013–2025, roční energie, trenérské balíčky a propagační série.

Identita zůstala zachovaná. Sestavení s přepínačem `--series v1` dává stejné karty, tisky, kontroly i `market-ids.json.gz` jako katalog v1. Odlišná jsou jen data vydání tří edic, která opravila session Historie. Plné sestavení obsahuje všech 16 298 původních tisků se stejnými poli. Seed na kopii vývojové databáze (11 986 kusů ve sbírce) zachoval všech 17 879 tisků, všechny kusy i 969 vazeb TCG Collector. Druhý seed nic nezmění.

### Pokrytí po sériích (po seedu)

| Série | Edice | Karty | Tisky |
| --- | ---: | ---: | ---: |
| Base | 6 | 494 | 1 120 |
| Gym | 2 | 264 | 533 |
| Neo | 7 | 413 | 781 |
| Legendary Collection | 1 | 110 | 228 |
| E-Card | 5 | 552 | 1 068 |
| EX | 20 | 1 739 | 3 748 |
| POP | 10 | 193 | 300 |
| Diamond & Pearl | 10 | 920 | 2 044 |
| Platinum | 6 | 541 | 1 131 |
| HeartGold & SoulSilver | 7 | 456 | 981 |
| Call of Legends | 1 | 106 | 198 |
| Black & White | 14 | 1 445 | 2 648 |
| XY (+ Yellow A Alternate) | 18 | 2 014 | 3 279 |
| Sun & Moon | 20 | 2 936 | 4 828 |
| Sword & Shield | 28 | 3 692 | 6 571 |
| Scarlet & Violet | 21 | 3 710 | 7 447 |
| Mega Evolution | 12 | 1 467 | 2 528 |
| World Championships Decks | 44 | 1 063 | 1 063 |
| Trainer kits | 24 | 528 | 524 |
| McDonald's Collection | 13 | 181 | 206 |
| Pokémon TCG Classic | 3 | 102 | 103 |
| Miscellaneous | 1 | 3 | 3 |

**Proti CardCorpus (324 anglických edic, 25 335 karet):** shodou edice a čísla je pokryto 24 689 karet (97,4 %). Rozšiřující edice 99,8 %, speciální 99,2 %, promo 93,4 %, balíčky 91 %, prize 94 %, tie-in 78 %, energie 66 %. Zbytek tvoří hlavně distribuce, které katalog vede jako tisky původních karet (vánoční kalendáře, Prize Pack, Battle Academy). CardCorpus je počítá jako samostatné karty.

## Srovnání zdrojů

| | TCGdex (revize `36e2f1af`) | TCGCSV / TCGplayer (kat. 3, 21. 11. 2026) | CardCorpus (release 2026-11-21) | TCG Collector |
| --- | --- | --- | --- | --- |
| Edice EN | 202 fyzických (+15 TCG Pocket) | 222 skupin | 324 (109 expanzí, 113 balíčků, 24 prize, 21 speciálních, 17 tie-in, 14 boxů, 13 promo, 13 energií) | zdroj vazeb pro 57 edic importu uživatele; celkový rozsah nešel ověřit |
| Karty EN | 21 439 | 28 283 karetních produktů (včetně oddělených produktů razítek a variant) | 25 335 | — |
| Tisky / varianty | explicitně u zhruba 16 700 karet; u 4 770 karet (XY, SM, část BW, trenérské sady) chybí | 45 807 podtypů cen (Normal, Holofoil, Reverse Holofoil, 1st Edition, Unlimited) | 45 003 variant s rolí, povrchem, razítkem a tiskovým během | podrobné varianty (Battle Academy, Prize Pack, razítka) |
| Produkty | — | 4 848 sealed položek (1 282 kódových karet, 265 kartonů) | 2 720 distribucí promo karet, ale ne katalog balení | — |
| Obrázky | 19 947 karet, loga 157 edic | produkty i karty 200 px přes CDN TCGplayer | 25 328 karet (AVIF 240/480/960 px), loga a symboly | ano, na `static.tcgcollector.com` |
| ID na TCGplayer | u variant novějších sérií | nativně | `marketplaces/` po variantách | — |
| Licence | MIT (repozitář); obrázky patří držitelům práv | neuvedena; pravidla: 1 průchod denně, vlastní UA, ne z prohlížeče | data CC BY 4.0 s uvedením „CardCorpus“; obrázky licence nekryje | podmínky nešly načíst (HTTP 403), bez veřejného API |

**Doporučení.** Primárním zdrojem identity zůstává TCGdex. Nese ID katalogu v1, má připnutelnou revizi, licenci MIT a čitelný zdrojový záznam pro každou kartu. CardCorpus je nejúplnější a nejlépe strukturovaný doplněk. Má jasnou licenci CC BY 4.0 a varianty s tiskovými běhy i razítky. Katalog z něj teď bere doklady tisků, záložní obrázky, loga a edice, které TCGdex nemá. TCGCSV slouží pro ceny, ID TCGplayer a katalog sealed produktů. TCG Collector zůstává zdrojem jen pro převod sbírky uživatele, ne pro hromadné stahování. Pokémon TCG API (pokemontcg.io) bude podle svého repozitáře 1. 3. 2027 vypnuto a jeho data nemají uvedenou licenci, proto se jako zdroj nepřidává.

## Dotažení k 100 % (druhé kolo, 22. 11. 2026)

Druhé kolo doplnilo 751 doložených tisků. Identifikátor ani pole žádného nasazeného tisku se nezměnily. Uzavřelo také 628 položek ruční kontroly, které teď mají doložený tisk.

| Krok | Výsledek |
| --- | ---: |
| Battle Academy 2020 jako tisky původních karet (`2020 · #39 Charizard Stamped · Normal`) | +79 tisků |
| Prize Pack Series 1–9: tisky původních karet, které tuto distribuci ještě neměly | +20 tisků; 1 109 už v katalogu bylo |
| Balíčky World Championships 2004–2012: chybějící razítka hráčů | +47 tisků; 423 už v katalogu bylo |
| Razítkové, prerelease, jumbo a povrchové varianty CardCorpus u XY, SM, BW a promo | +605 tisků |
| Promo karty s více produkty TCGplayer (produkt bez kvalifikátoru, karta v sadě CardCorpus) | karet bez tisku 73 → 15 |
| Obsah hlavních druhů balení z popisu TCGplayer (počty boosterů a položky) | 87 produktů, z toho 61 s počtem boosterů |
| Garantované promo karty z distribucí CardCorpus (ETB, Booster Box, Booster Bundle) | 13 karet u 12 produktů |

Pravidla tak, jak běží v `scripts/build-catalog.cjs`:

- **Tisk původní karty z distribuce** vzniká, jen když se původní karta najde jednoznačně podle jména, čísla a vytištěné velikosti sady.
- **Prize Pack a Holiday Calendar** se přidají jen kartě, která danou distribuci ještě nemá. Když ji má s jiným povrchem, jde karta do kontroly.
- **Hráč balíčku WCD** se určí z razítek, která v TCGdex nese většina původních karet balíčku. Bez jasné většiny jde celý balíček jako jedna položka do kontroly.
- **Varianta CardCorpus** se stane tiskem jen se známým povrchem. Povrch uvádí CardCorpus, případně ho určí podtyp TCGplayer stejné varianty. Speciální varianta bez razítka se převezme jen tehdy, když se od standardní liší výhradně povrchem (`differsFromStandard: {finish}`), například cosmos holo z blistru.
- **Položky kontroly**, které teď mají doložený tisk, uzavře seed přes `reviewedStamp` / `resolves`.
- **Obsah balení** se přebírá jen z výslovných vět popisu, například „Each Elite Trainer Box contains: 8 … booster packs“. Boostery se přiřadí edici produktu, jen když text nejmenuje jinou. Build & Battle box drží „1 of 4“ promo karet, proto se jeho promo karty za garantovaný obsah nepovažují. Chybové a testovací varianty distribucí se vynechávají.

## Co chybí a proč

1. **Karty bez doloženého tisku (15 s kontrolou „unknown“).** Převážně trofejní promo karty BW (Victory Cup, Tropical Beach a Champions Festival podle umístění) a Unit Energy. TCGplayer je vede jen jako samostatné produkty podle umístění nebo je nevede vůbec a CardCorpus neuvádí povrch.
   - Čtrnáct z nich v databázi nemá žádný tisk: BWP 7, UPR 4, FLI 2, XYP 1.
   - Tropical Beach BW28 má jen razítkový tisk z balíčku WCD 2011 (Ross Cawthorn). Jeho základní tisk doložený není.
   - V databázi je bez jakéhokoli tisku celkem 57 karet. Kromě těchto 14 jde o 43 karet z doplňku TCG Collector, u nichž doplněk žádný tisk neuvádí a nemají ani položku kontroly: Sun & Moon 164–172 (9), Yellow A Alternate (28) a 2020 Energies (6). Tak tomu bylo už před rozšířením katalogu.
2. **Ruční kontrola (769 položek).**
   - Z katalogu v1 zůstává 285 položek: distribuce ke sladění (169), nejasný základ (97) a další drobné rozpory.
   - Varianty CardCorpus bez povrchu: 230 položek, hlavně jumbo (64) a razítka bez povrchu (125).
   - Distribuce: 94 karet bez jednoznačné původní karty, 62 rozporů v povrchu u Prize Pack a kalendářů, 16 karet Battle Academy bez razítka balíčku a 15 balíčků WCD bez určitelného hráče.
   - Rozpory TCGplayer a CardCorpus (13), možné duplicity v TCGdex (11), nezmapované tisky (11) a karty už vedené jinak (33).
3. **Balíčky WCD bez hráče (15 balíčků, asi 380 karet).** CardCorpus jméno hráče neuvádí (ani v popisu) a TCGdex tyto balíčky nevede. Doplnit je jde jen se seznamem balíčku a jménem hráče z jiného zdroje.
4. **Gym Series 1–3.** CardCorpus neuvádí povrch a TCGplayer je nevede. V katalogu je 33 karet, zbytek čeká v kontrole.
5. **Obrázky a loga.** 4 karty nemají obrázek a 60 edic nemá publikované logo. Obojí je zdokumentované v `missing`.
6. **Obsah balení.** Hlavní druhy: doložený obsah má 91 ze 188 produktů. U ostatních TCGplayer obsah nevypisuje, typicky u starších booster boxů jen reklamní text. Ostatní druhy (tiny, kolekce, blistry) zatím jen podle názvu nebo vůbec.
7. **Kde kartu získat.** Pravidla původu (`card-origin-rules.json.gz`, `origin-promos.json`) pokrývají původních 69 edic. Nové produkty s počtem boosterů a garantovanými promo kartami se ale v detailu karty už zobrazují.

## Cesta k ~100 %

1. **Balíčky WCD 2004–2012 bez hráče:** doplnit podle oficiálních seznamů balíčků se jménem hráče, nebo celé balíčky převést na samostatné edice s aliasy na stávající razítkové tisky. To je otevřené rozhodnutí pro uživatele.
2. **Varianty bez povrchu (jumbo, razítka):** dohledat povrch na fotografiích CardCorpus nebo v produktech TCGplayer a schválit je v administraci (`manage.mjs review`).
3. **Rozpory Prize Pack a Holiday Calendar (62):** ověřit povrch na fotografii karty a rozhodnout v administraci.
4. **Obsah dalších druhů balení:** rozšířit čtení popisu TCGplayer na tiny, kolekce a blistry (stejná pravidla).
5. **Aktualizace:** jednou denně `fetch-catalog-sources.mjs --only tcgcsv` a `sync-tcgcsv.mjs`. Při novém mapování spustit `backfill-price-history.mjs`. Revize TCGdex a release CardCorpus se mění připnutím nové verze. Verze katalogu i produktů se odvozuje z obsahu.

## Výkon a velikost

- `node scripts/benchmark.mjs` (syntetických 20 000 a 50 000 karet): hledání 25/51 ms, chybějící tisky 53/139 ms, Radar 84/179 ms.
- Kopie vývojové databáze s katalogem 21 623 karet, ustálený stav: přehled edic 33 ms, hledání 46–65 ms, stránka 100 katalogu 83–88 ms (v1: 69 ms), chybějící tisky 94 ms (v1: 127 ms), Radar 146–198 ms (v1: 65 ms kvůli více cenám), detail karty 13 ms, seznam produktů 13 ms. Edice z CardCorpusu přidávají 6 % karet.
- Seed čisté databáze trvá 3,8 s a přechod ze stávající 3,8 s. Čerstvě naseedovaná databáze má zhruba 59 MB, včetně záznamu importu v `import_rows`.
- `/api/products` posílá zkrácený seznam: 825 KB, po kompresi Caddy zhruba 65 KB.
- Data v `data/` mají 5,5 MB (`catalog.json.gz` 0,97 MB, `card-images.json.gz` 1,6 MB). Offline seznam PWA má 196 KB. Obrázky karet mají 2,3 GB (45 850 souborů, předtím 1,1 GB) a nasazují se samostatným archivem (`--with-fronts` nebo `POKELANDIA_FRONTS_ARCHIVE`).

## Ověření

- `npm test`: 84/84, z toho 8 testů v `tests/catalog-coverage.test.mjs`. Testy hlídají identitu, doklady, 1st Edition, přesné ceny, produkty, obrázky, duplicity z CardCorpusu, tisky z distribucí a obsah balení.
- `node scripts/check-card-images.mjs`: 22 925 párů obrázků a 4 zdokumentované výpadky. Druhé kolo obrázky nemění, takže vydání nepotřebuje `--with-fronts`.
- Přechod z katalogu vydání 0506 na nový (kopie DB): 0 ztracených a 0 změněných tisků, 628 kontrol uzavřených, 769 otevřených. Seed trvá 4,5 s.
- `scripts/browser-check.mjs` (Playwright 1.63, Chromium): s plnými daty včetně historie cen prošly desktop, telefon i tablet (2 běhy po sobě). Krok „K přiřazení“ byl nestabilní, protože test klikal na kandidáta dřív, než se vykreslil panel hledání, a jeho přímé zápisy do testovací databáze narážely na zámek importu historie cen. Test teď na panel počká a zápisy mají `busy_timeout`.
- `data/price-history.json.gz` je přepočítaný po dnech (1 018 dní, 30 907 tisků místo 30 337, 5,88 milionu bodů, žádná řada neubyla). Verze souboru se ale odvozuje jen ze dnů a zůstala stejná (`…-2026-11-21-1018`), takže server na produkci nové řady sám nenaimportuje. Úprava verze patří do `scripts/backfill-price-history.mjs` (session redesign).
- Ruční kontrola v prohlížeči (první kolo): série Base, detail Base Set Charizard, přehled balíčků World Championships, detail Groudon-EX z WCD 2015 a stránkování produktů.

## Rozhodnutí pro provozovatele

- Obrázky CardCorpus (2 173 karet, 41 log) a TCGdex se zveřejňují stejně jako dosavadní obrázky z TCGdex, TCGplayer a TCG Collector. Práva k obrázkům mají držitelé práv a licence zdrojových dat je nepokrývají. Plán pro VPS doporučuje před veřejným zpřístupněním ověřit oprávnění.
- Nasazení zvětší archiv obrázků na 2,3 GB.
- Zda převést balíčky WCD 2004–2012 na samostatné edice (bod 2 cesty k 100 %).
