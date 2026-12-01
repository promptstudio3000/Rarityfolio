# Rarityfolio · předání 27 bodů Claudeovi

**1. prosince 2026.** Základem je `main` na `9ac768642397d453d902fa4e060beba40d0db590` po sloučení Claudeova PR #131. Implementaci a regresní testy obsahuje commit `b1bcc5c89622643384e1c70d2c652bbb952f2ad8`. Větev v přiloženém Git bundle se jmenuje `codex/audit-followup-27`. Tento dokument je jejím druhým commitem. Kontrola proběhla lokálně. Produkční nasazení ani migrace L05 neproběhly.

## Převzetí v samostatné pracovní kopii

Rozbal předávací ZIP. Následující příkazy spusť ve svém existujícím klonu Rarityfolia, který má výše uvedený základ. Nastav `BALICEK` na absolutní cestu k rozbalené složce. Samostatný worktree umožní porovnat změny i vedle rozpracované práce na `main`.

```sh
git cat-file -e 9ac768642397d453d902fa4e060beba40d0db590^{commit}
git bundle verify "$BALICEK/RarityFolio-opravy-27.bundle"
git fetch "$BALICEK/RarityFolio-opravy-27.bundle" refs/heads/codex/audit-followup-27:refs/heads/overeni/codex-27
git worktree add ../rarityfolio-overeni overeni/codex-27
cd ../rarityfolio-overeni
git log -2 --oneline
git diff --stat 9ac7686..b1bcc5c
```

Použij Node 24 a Python 3. V novém worktree nainstaluj závislosti pomocí `npm ci`. Příkazy níže spouštěj nad testovacími daty. Ulož výstup testů, použitý commit, verzi systému a snímky k ručním scénářům.

```sh
node scripts/check-release.mjs
node scripts/modulepreload.mjs --check
node scripts/i18n-extract.mjs
bash -n deploy/activate.sh
node --test --test-force-exit tests/zip64.test.mjs tests/collections-media.test.mjs tests/collections-api.test.mjs tests/market-escrow.test.mjs tests/lots-liquidity.test.mjs
node --test --test-force-exit tests/missing-started.test.mjs tests/dex.test.mjs tests/forum.test.mjs tests/messages.test.mjs tests/modulepreload.test.mjs
node --test --test-force-exit tests/mtg-import.test.mjs tests/mtg-scan.test.mjs tests/captures.test.mjs tests/grade-cv.test.mjs tests/ios-build.test.mjs tests/screenreview-latest.test.mjs
npm test
```

### Dosavadní výsledky

- V 98 testovacích souborech Node zaznamenal **507 úspěšných testů, 9 selhání a 1 ukončení limitem**. Součet používá poslední výsledek pro každý soubor. Deset nedokončených HTTP scénářů vyžaduje místní server. V tomto běhu systém odmítl otevřít místní port (`listen EPERM`). Týkají se `http-acceptance`, `http`, `journal-http`, `scan-games`, `v2-serving`, `profile` a `screenreview`. Zopakuj celý běh tam, kde funguje localhost. Přiložený `vysledky-testu.json` má počty po souborech.
- Kontroly releasu, seznamu přednačítaných modulů, slovníků a syntaxe aktivačního skriptu prošly. Swift prošel syntaktickou kontrolou. Xcode nedokončil sestavení kvůli nedostupnému stažení balíčku Capacitor z GitHubu.
- Pythonový test `tests/gallery-index.py` prošel pěti kontrolami. Vyžaduje NumPy a Pillow. Používá deterministickou náhradu výpočtu obrazového vektoru. Přesnost skutečného rozpoznávače se hodnotí samostatně.
- Git bundle obsahuje změny kódu a datového katalogu vůči výchozímu commitu. Pro srovnání výkonu jsou v předávacím ZIPu také měřicí skript a dva stručné protokoly. Soukromá databáze součástí předání není.

## Kontrola všech bodů

| Bod | Co je v kódu | Jak ověřit výsledek |
|---|---|---|
| **V03 · P1** | ZIP64 zapisuje CSV a fotky po částech ze stejné čtecí transakce. `manifest.ndjson` spojuje položku a přílohu s cestou, hashem, očekávaným počtem bajtů a stavem. | `zip64` vytvoří **65 536 položek** včetně souboru o **4 097 MiB**. Python přečte poslední položku za hranicí 4 GiB. V jednom běhu vzrostla rezidentní paměť o 147,1 MiB. `collections-media` ověřuje běžný export včetně chybějící fotky. Na stagingu stáhni velký export, současně otevři katalog, přeruš stahování a ověř úklid dočasné složky. Vyber v Nastavení sbírky osobní ZIP a pak ZIP k předání. U druhé volby (`private=0`) test kontroluje, že zmizí soukromé sloupce CSV i zmínka o dokumentu v manifestu. |
| **M03** | Výběr nejhodnotnějších položek a pořadí portfolia používají společnou měnu před ořezem. Shody rozhoduje stabilní ID. | `collections-api` obsahuje 65 levnějších částek po 100 Kč a položku za 20 EUR. Dražší položka musí být na první stránce. U dvou stejných částek musí být pořadí při opakování stejné. Projdi také `portfolio`. |
| **M07** | Tržiště filtruje přípustné a viditelné nabídky před stránkováním. Výpočet likvidity rozlišuje hru a období. | `market-escrow` obsahuje hledanou polskou nabídku až za 200 výchozími kandidáty. Výsledkem musí být tato nabídka. Bez filtru ověř dvě stránky bez překryvu. Na skutečném objemu změř čas a paměť, výběr dosud zpracovává celý vhodný soubor kandidátů. |
| **U06** | Rarity sjednocují mezery a velikost písmen. Počet i seznam používají stejný rozsah. Starší URL dál fungují. | `missing-started` ověřuje `Double Rare`, `Double rare` a variantu s mezerami. Výběr obsahuje jednu raritu, počet ve dvou edicích je 2, po omezení na rozpracovanou edici 1. V rozhraní zkus uloženou URL a přechod Vlastním ↔ Chybí u Magicu a One Piece. |
| **U07** | Fórum posílá stránku do API, schránka řadí až po vyloučení blokovaných a suspendovaných. Seznam ilustrátorů i karty jednoho autora mají stránky po 60. | `dex` projde 301 nalezených autorů a všech 601 karet testovaného autora bez duplicit. V živém rozhraní přejdi přes poslední stránku 5ban Graphics, vrať se tlačítkem Zpět. U schránky dej blokované protistrany mezi nejnovější zprávy a ověř zaplnění stránky staršími viditelnými vlákny. Fórum má první stránku `0`, schránka `1`. |
| **U08** | Přepnutí hry zahazuje zastaralé odpovědi. Veřejný odkaz rozlišuje nenalezený obsah a nedostupnost, kopírování a hvězdy potvrzují skutečný výsledek. | Zpozdi odpověď pro Pokémon, přepni na Magic a vrať odpovědi v opačném pořadí. Karty, filtry a označení musí patřit poslední hře. Dále vyzkoušej neplatný odkaz, 500, offline režim a zamítnutou schránku u lotu. U chybného zápisu hvězdy nesmí rozhraní oznámit úspěch. |
| **M09** | Nový lot ukládá konkrétní `printing_id` a cenový snímek s částkou, měnou, zdrojem a časem, pokud je cena doložená. Využívá dosavadní JSON položek. Odstraněné duplicitní obsluhy kliknutí dříve zasahovaly do jednoho uložení dvakrát. | `lots-liquidity` rozlišuje cenu dvou tisků, zachovává nabídku v EUR a ověřuje historický lot bez ID. Změň cenu druhého tisku, otevři původní lot a zkontroluj částku i měnu. U nejednoznačného starého záznamu musí být zřejmá potřeba určit tisk. |
| **M10** | Tři importní cesty sdílejí zápis nabídek a porovnávají čas pozorování. Externí ingest vyžaduje čas na řádku nebo dávce a podporovanou měnu. | `market-escrow` pošle novější stav, opožděný levnější stav, stav bez času a neznámou měnu. Poslední věrohodný stav musí zůstat. U skutečných externích producentů před přepnutím ověř přítomnost `observed` na řádku nebo dávce. |
| **M08** | Generátor Magicu ukládá dvojice jazyk × povrch z jednotlivých zdrojových záznamů. Import a skener ověřují dovolený pár. Přiložený katalog byl převeden z dostupného lokálního snímku. | `mtg-import` a `mtg-scan` ověřují neprokázaný jazyk/povrch a zachování dříve vlastněného tisku. Další krok je kompletní přegenerování ze Scryfallu podle postupu níže. |
| **D12** | Detail, seznam a výloha používají pořadí fotografií podle pozice a ID. Veřejná výloha vylučuje soukromé dokumenty. Kontrola limitu 12 následuje po deduplikaci. | `collections-media` nahraje stejnou fotku při plné kapacitě a ověří titulní snímek. V UI dej dokument před dvě veřejné fotky a zaměň pak pořadí těchto dvou. Otevři detail, seznam a odkaz v odhlášeném okně. |
| **N07** | Grading vede fyzický rozměr karty přes kalibraci a uloží ho ke straně měření. Yu-Gi-Oh! používá 59 × 86 mm. | `grade-cv` porovnává známé okraje 2 a 3 mm s tolerancí 0,18 mm na syntetickém obrazu. Na iPhonu změř kartu vedle fyzické předlohy, ulož obě strany, znovu otevři report a zkontroluj `cardMm` i okraje. Srovnej s kartou 63 × 88 mm. |
| **N08** | Server po startu obnovuje frontu 3D náhledů. Prohlížeč uvolňuje prostředky při zavření, lokální galerie ověřuje model i obsah fotek, OCR úlohy sdílejí jednoho workera. | `captures` obnoví již uloženou čekající úlohu a prověří soubor podle hashe. Spusť `python3 tests/gallery-index.py`. Na stagingu přeruš také výměnu jednorázového oprávnění přímo mezi vzdálenou odpovědí a lokálním uložením. Na telefonu opakuj otevření a zavření 3D, zařaď po sobě OCR etikety i karty a sleduj počet workerů a paměť. |
| **N04** | Odkazy v nativním obalu sestavuje nakonfigurovaná HTTPS doména. Swift bridge stahuje chráněné soubory s relací. Sdílení a přehrávání pracují s lokálním souborem. | Bod čeká na iPhone. Sestav s `RARITYFOLIO_API_BASE` nastaveným na staging. Po přihlášení nasdílej veřejnou URL, ulož CSV i ZIP a přehraj soukromé video. Po odhlášení zopakuj nové stažení a přepni účet. |
| **K04** | JSON profilu a jeho HTML náhled rozhodují o viditelnosti podle stejného pravidla a návštěvníka. Fotografie výlohy před odpovědí 304 znovu ověří platnost publikace. | `profile` má samostatný test pro suspendovaný účet. Porovnej HTML a JSON jako host, vlastník a blokovaný uživatel. U fotky si ulož `ETag`, odvolej výlohu a pošli původní `If-None-Match`. Server už nesmí potvrdit použití staré kopie. |
| **K05** | Seznam, součty a výchozí záložka hlídání respektují aktivní hru. Poller vybírá až 48 záznamů a omezuje souběh na dva. | Založ jediné hlídání Magicu. Přepni do Pokémonu a zpět, porovnej odznak, záložku i řádky. Ve větší frontě zaznamenej stáří nejstarší položky. Po chybě zdroje ověř další pokus zhruba po 15 minutách. |
| **L03** | Nový service worker čeká na dokončení staré relace. Instalace nové verze nespouští automatické obnovení rozepsané stránky. | Otevři dvě karty s různými rozepsanými formuláři. Na stagingu změň verzi workeru, zkontroluj hodnoty i kurzor, zavři obě karty a znovu spusť aplikaci. Koordinátor při sloučení zvýší verzi `shell-NN` podle `PRACE-VLAKNA.md`. |
| **L04** | Při opuštění historie se odstraní její posluchače. Opakovaná inicializace relace sdílí jeden interval. | Desetkrát přejdi historie → profil, zopakuj přihlášení a použij Zpět. Jedno gesto smí vyvolat právě jednu reakci. V nástrojích prohlížeče porovnej počet posluchačů a souběžných periodických požadavků. |
| **L06** | Přihlášení nečeká na volitelný katalog. Skener se načte při prvním použití, jeho moduly vynechává i instalace offline shellu. Po neúspěchu jde otevření zopakovat. | `modulepreload` simuluje instalaci, první otevření i další offline načtení. V čistém prohlížeči během přihlášení nesmí být požadavek na `scan-flow.js` nebo `camera.js`. Na první online otevření skeneru požadavek přijde. Zkus také jeho dočasné 503. |
| **L05** | Kompletní úprava UI, API a databázového omezení je připravena samostatně v `docs/patches/L05-profile-year.patch`. Číslo 35 čeká na přidělení koordinátorem. | `git apply --check docs/patches/L05-profile-year.patch` prošlo. Nad kopií databáze byl zachován původní řádek, prošel rok 1985 i kontrola cizích klíčů. Po přidělení čísla aplikuj patch v samostatné větvi, spusť `migrations` a `profile`, přes UI ulož 1985 a zkus budoucí rok. |
| **U04** | Na šířce do 359 px ustoupí dekorace registrace a slogan i štítek nabídek se mohou zalomit. | Čeká na vizuální převzetí. Při 320 a 360 CSS px otevři registraci a nabídky v obchodech v češtině i němčině. Vyfoť skutečné obrazovky. Text musí být celý, bez překryvu tlačítka a bez vodorovného posunu stránky. |
| **U09** | Překlady používají statické klíče a parametry pro čísla. Opakované potvrzení vlastního zájmu znovu použije již vytvořený záznam. | Extraktor nyní najde **3 546 klíčů**, všech šest slovníků má 3 546 překladů. `interests` prověřuje opakované požadavky. V UI proveď rychlý dvojklik, ověř jedinou sbírku a vyzkoušej počty přes 1 000 v různých jazycích. |
| **V01** | Detail čte jeden produkt, seznam vrací stránku po 48 a porovnání má vlastní menší dotaz. Staré volání `products` zůstává pro dosavadní klienty. | V panelu Síť zkontroluj `/api/product?id=…`, `/api/product-page` i přechod na další stránku. Změř velikost JSON a ověř shodu cen vybraného ID s původním výsledkem. |
| **V02** | Měření před a po zahrnulo plán SQLite, RSS i objem výsledků. Cenová historie umí ověřit verzi a SHA-256 komprimovaného souboru před rozbalením, mince mají předpočítané vyhledávací údaje. | Opakuj měření z tabulky níže. Ověř čerstvý a opakovaný start, neodpovídající hash, český i cizojazyčný dotaz a odezvu druhého uživatele při pomalém dotazu. Pro vyhledávání Pokémonů rychlostní přínos prokázán nebyl. |
| **V05** | Aktivace ověřuje archiv, ID releasu, soubory a modulové vazby v dočasné složce. Potom atomicky přepne `current` a ověří identitu běžící verze. | Syntaxe a kontrola obsahu prošly. Na **izolovaném stagingu** zkus správné vydání, vadný kontrolní součet, platný archiv s chybějícím modulem a selhání až při startu. Po prvních dvou druzích chyby nesmí přepnout ukazatel, po selhání startu musí znovu běžet původní verze. Přilož předchozí a výsledné ID i výstup `/api/v2/health`. |
| **V06** | Screenreview v přehledu „latest“ ukáže poslední pokus včetně chyby a připojí předchozí úspěšný výsledek. `--strict` vrací chybu při neúplném běhu. | `screenreview-latest` zapisuje nejdřív úspěch a pak chybu nad stejným záběrem. Otevři přehled, navštiv detail posledního úspěchu a ověř nenulový návratový kód neúspěšného ostrého snímkování. |
| **K06** | Otevřené rozhodnutí vlastníka o rozsahu výlohy a kontaktu. Dosavadní publikace může zahrnout budoucí přírůstky. | Návrh předkládá vlastníkovi tři volby – **vybrané položky / celá sbírka**, **zahrnout budoucí přírůstky** a **povolit kontakt**. Upřesnit také výchozí hodnoty pro existující odkazy. Teprve schválenou kombinaci otestovat na novém přírůstku a z pohledu odhlášeného návštěvníka. |
| **K07** | Ve veřejných pracovních zněních byly odstraněny redakční pokyny. Stávající návrh stále obsahuje zástupná pole pro nepotvrzené údaje. | Vlastník potvrdí právní identitu, IČO, sídlo, kontakty, hosting, retenční lhůty, pravidla pro věk a den účinnosti. Pak projdi skutečně vykreslené stránky v aplikaci a odkazy z registrace. K uzavření patří kontrola každého zástupného pole a schválení výsledného znění vlastníkem. |

## Měření V01 a V02

Stejný lokální snímek SQLite, čtyři stejné operace, samostatný proces pro každou verzi. Medián vychází z dvanácti opakování po prvním volání. Měří se volání serverové funkce. Časy sítě a vykreslení do nich nevstupují. Počet bajtů je velikost serializovaného JSON před kompresí.

| Operace | JSON před → po | Teplý medián před → po |
|---|---:|---:|
| Detail stejného balení | 845 112 → 774 B | 24,95 → 0,027 ms |
| Seznam balení, nový dotaz po 48 | 844 687 → 16 330 B | 18,50 → 7,33 ms |
| Pokémon, `Pikachu` | 25 681 → 25 681 B | 112,32 → 119,82 ms |
| Mince, `2 euro` | 8 239 → 8 239 B | 32,36 → 44,01 ms |

Mediány vyhledávání obou katalogů byly ve druhém běhu vyšší. Absolutní čas ovlivňuje souběh dalších procesů a stav cache. Před dalším zásahem zopakuj měření v klidu a porovnej pořadí vrácených ID. Přiložený skript `mereni-v02.mjs` použij dvakrát, pokaždé s vlastní kopií stejné testovací databáze s alespoň jedním uživatelem a produktem. Například `RARITYFOLIO_DB=/cesta/k/testovaci-kopii.sqlite node "$BALICEK/mereni-v02.mjs" /cesta/ke/worktree`. Průběh i plán dotazu se vypíšou na standardní výstup.

## Dokončení katalogu Magic

V přiloženém katalogu je **111 108 záznamů**. U **66 965** lze ze starého snímku doložit úplnou nabídku povrchů pro všechny jeho uvedené jazyky. U **44 143** z něj všechny kombinace doložit nelze. Jde o počet záznamů s omezenými podklady. Část kombinací v takovém záznamu může být platná a potvrzená. Katalog nepřidává kombinace pouhým vynásobením seznamu jazyků a povrchů.

Na stroji se sítí vytvoř nový výstupní adresář a spusť `node scripts/mtg-catalog.mjs --out /cesta/k/novemu-vystupu`. Pokud už máš původní vstupy (`default-cards.jsonl.gz`, `all-cards.jsonl.gz`, `sets.json`, `price_guide_1.json` a podle dostupnosti `bulk.json`), použij také `--dir /cesta/ke/vstupum`. Porovnej vzorky vícejazyčných karet s odlišným povrchem, nespárované skeny a staré vlastněné tisky. Až po kontrole vyměň datové soubory katalogu. Zde síť nepovolila stažení originálu.

## Výstup nezávislé kontroly

Ke každému z 27 ID zapiš **prošlo / selhalo / čeká**, testovaný commit, příkaz nebo konkrétní kroky a pozorovaný výsledek. U selhání přidej první reprodukovatelný případ, relevantní výřez logu a dotčenou cestu. U iOS přilož model a verzi iOS, u U04 jazyk a šířku, u V05 ID obou vydání. Zachovej samostatný stav pro kontrolu kódu, skutečné zařízení, staging a produktové rozhodnutí. Tím bude zřejmé, co je možné sloučit a co vlastník ještě potřebuje uzavřít.
