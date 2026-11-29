# Inventura mrtvého a zastaralého kódu – Pokelandia (2026-11-22)

Inventura je READ-ONLY. Nic nebylo upraveno, smazáno ani přesunuto. Server ani testy neběžely, takže žádný nález není ověřen spuštěním.

**Čísla řádků platí k 22. 11. 2026, 21:07.** V projektu souběžně pracují jiné relace. Soubory `public/app.js`, `public/features.js`, `public/ui.js`, `public/v2-grading.js`, `public/v2-grade-*.js`, `public/sw.js` a `.claude/launch.json` se během inventury měnily. U každé položky je proto i řetězec, podle kterého ji najde `grep`.

**Rozsah.** `public/*.js` (43 souborů), `server/*.mjs` a `server/v2/*.mjs` (57), `scripts/` včetně `distribution/`, `tests/` (42 souborů `.mjs`), `data/`, `deploy/`, `.claude/launch.json` a dokumenty v kořeni. Mimo rozsah zůstaly `public/assets/`, `runtime/` a mrtvé selektory v CSS.

**Stupně jistoty.** *Jistě* znamená, že symbol nebo řetězec nemá v `public/`, `server/`, `scripts/`, `tests/` ani `deploy/` žádné jiné použití a dynamické skládání názvu bylo vyloučeno. *Pravděpodobně* znamená, že použití existuje jen v nouzové větvi, v testu nebo jako ruční volání. *Nejisté* má vždy uvedený důvod.

## Shrnutí

| # | Položka | Kde | Jistota | Riziko odstranění |
|---|---|---|---|---|
| 1 | Čtyři akce kamery bez tlačítka | `public/app.js:870–880` | jistě | nízké |
| 2 | Akce a formulář `proposal` (starý návrh 1 za 1) | `public/app.js:1026`, `1190–1191` | jistě | nízké |
| 3 | `const mobile` | `public/app.js:58` | jistě | žádné |
| 4 | `stageBusy` | `public/camera.js:249` | jistě | žádné |
| 5 | `export { input }` | `public/features.js:249` | jistě | žádné |
| 6 | `installOffers` | `server/market-data.mjs:4` | jistě | žádné |
| 7 | `resetTraitCache` | `server/v2/traits.mjs:80` | jistě | žádné |
| 8 | `compatible` | `server/v2/imports.mjs:351` | jistě | žádné |
| 9 | `tradeView`, `gradeView` (přepsané v `v2.js`) | `public/features.js:298`, `324` | pravděpodobně | nízké až střední |
| 10 | Routy `POST scan`, `GET/POST pack`, `POST propose`, `POST admin/price`, `GET v2/trader` | `server/main.mjs:188`, `216–217`, `359–362`, `379`; `server/v2/trades.mjs:432` | pravděpodobně | střední (testy, data) |
| 11 | Klient volá neexistující routu `scan-frame` | `public/live-scan.js:66` | nejisté | – |
| 12 | 11 ze 14 konfigurací míří na neexistující databázi | `.claude/launch.json` | jistě | žádné |

## 1. Frontend (`public/*.js`)

### 1.1 Jistě mrtvé

- **`const mobile`** – `public/app.js:58`. V souboru má jediný výskyt a žádné volání `mobile()`. Sousední `desktop` se používá. Riziko žádné.
- **`case 'open-camera'`, `'camera-dismiss'`, `'camera-fallback'`, `'camera-resume'`** – `public/app.js:870`, `872`, `876`, `879`. Každý z řetězců má v `public/` jediný výskyt, a to tento `case`. Tlačítka `action('open-camera', …)`, `action('camera-dismiss', …)` a `action('camera-fallback', …)` existují už jen v `design/archiv/pred-sjednocenim-20261122-1405/public/pack.js:220` a `camera.js:11`, `18`. Dnešní skener generuje jen `camera-shutter`, `capture-file`, `scan-opts`, `scan-alts` a `dismiss` (`public/pack.js:94–284`). Po odstranění zůstane import `resumeCamera` na `public/app.js:2` bez použití v `app.js`. Uvnitř `camera.js` se funkce volá dál (řádky 154 a 216). Riziko nízké.
- **`case 'proposal'` a formulář `proposal`** – `public/app.js:1026` (blok asi 16 řádků) a `1190–1191` (`api('propose', …)`). V `public/` není žádné `data-action="proposal"` ani `action('proposal'`. Řádek nabídky v `public/features.js:264` dnes vede odkazem na `v2-trade-new`. Akce `settle` a `del-listing` jsou živé (`public/features.js:262`, `275–276`). Riziko nízké.
- **`export function stageBusy`** – `public/camera.js:249–252`. Jediný výskyt v celém projektu. Riziko žádné.
- **`export { input };`** – `public/features.js:249`. Z `features.js` importují jen `camera.js` (`runScan`), `app.js` (seznam bez `input`), `v2-trades.js` (`tradePanels`) a `v2.js` (`profileView`). Riziko žádné.
- **Pole `pending` v návratové hodnotě `tradePanels()`** – `public/features.js:296`. `public/v2-trades.js` čte jen `v1.d`, `v1.mine`, `v1.body` a `v1.legacy` (řádky 115–134). Riziko žádné.
- **Nepoužité importy:**
  - `public/v2-products.js:2` – `action`, `empty`, `pct`, `grid` (každý má v souboru 1 výskyt).
  - `public/wishlist.js:11` – `field` (1 výskyt).
  - `public/v2-grade-centering.js:14` – `CORNER_IDS`, `EDGE_IDS` (1 výskyt). Soubor se právě upravuje, proto jen *pravděpodobně*.

### 1.2 Pravděpodobně mrtvé (nouzové větve)

- **`tradeView`** (`public/features.js:298–321`) **a `gradeView`** (`324–360`). V mapě `views` je registruje `public/app.js:379–380` (`trade: tradeView, grades: gradeView`). Hned za nimi je `...(ext.views?.(q) || {})` a `public/v2.js:71–72` oba klíče přepisuje (`trade: () => tradesView(q)`, `grades: () => gradingView(q)`). Funkce z `features.js` se vykreslí jen tehdy, když selže `import('./v2.js')` (`public/app.js:452`, `.catch(() => null)`). `v2.js` je v shellu service workeru a hlídá ho `scripts/check-release.mjs`, takže jde o pozůstatek z doby dvou edic. S nimi odpadá `body.proposals` (`features.js:294`) a importy na `app.js:50–51`. Riziko nízké až střední: při selhání načtení `v2.js` by `#trade` a `#grades` spadly na přehled.
- **Větev `u.member && !opts.publicPanel`** – `public/features.js:388`. `profile` přepisuje `public/v2.js:93` a členovi vždy předá neprázdný `publicPanel` (`public/v2-profile.js:445–446`). Obsluha `el.name === 'visible'` na `public/app.js:1267` mrtvá není, stejný přepínač generuje `public/v2-profile.js:463`.
- **Chybová hláška `pack_changed`** – `public/ui.js:212`. Chybu hází jen `server/packs.mjs:32–60` a ten nemá na klientu volajícího (viz 2.3).
- **`serverFrame()` a volání `api('scan-frame', …)`** – `public/live-scan.js:61–71`. Routa `scan-frame` není v `server/` ani v `deploy/scan-service/` (0 výskytů). První volání tedy vždy skončí v `catch`, nastaví `serverFrames = false` a dál běží `localFrame`. **Nejisté:** může jít o přípravu na budoucí endpoint skenovací služby. Dokumenty `design/SKENER-*.md` ho ale nezmiňují.

### 1.3 Zbytečné exporty (kód je živý, jen se nepoužívá mimo vlastní soubor)

Odstraněním slova `export` se nic nerozbije. Jistota je *jistě* vůči `public/`, `server/`, `scripts/` i `tests/`.

- `public/camera.js:41` `dropKept`
- `public/history.js:13` `historyData`
- `public/journal.js:149` `changeTitle`
- `public/live-scan.js:332` `detectCards`
- `public/price-view.js:117` `tilePrice`, `:143` `comparableAsks`
- `public/scan-flow.js:12` `forgetScanPhoto`
- `public/ui.js:969` `symbolOf`
- `public/v2-trade-math.js:6` `UNBALANCED`, `:8` `sideValue`
- `public/v2-grade-wear.js:11` `WEAR`, `:26` `severityOf`
- `public/v2-grade-quality.js:118` `exposure`
- `public/v2-grade-cv.js`: `UNSURE` (19), `TILT_PPM` (21), `BAND` (23), `downscale` (60), `quadScore` (380), `refineQuad` (635), `warp` (709), `findBorders` (796), `borderBands` (979)

Soubory `v2-grade-*` se právě upravují, jejich řádky jsou orientační.

**Exporty použité jen v testech:**

- `public/v2-grade-cv.js:703` `project` – v produkčním kódu nemá žádné použití, volají ho jen `tests/grade-cv.test.mjs:33` a `tests/grade-synthetic.mjs:31`.
- `orderCorners` (166) a `homography` (675) v `public/v2-grade-cv.js`, `edgeBlur` (29) a `glareMap` (78) v `public/v2-grade-quality.js`, `shareError` (187), `meets` (194) a `effectiveRows` (206) v `public/v2-grade-standards.js` – používají se uvnitř souboru a navíc v testech. Ponechat.

### 1.4 Akce a formuláře proti `data-action` / `data-form`

Porovnáno 113 obsluhovaných akcí (`case` v `clicked()` a klíče objektů `historyActions`, `cardmarketActions`, `journalActions`, `copyActions`, `collectActions`, `valueActions`, `dexActions`, `calendarActions`, `gradingActions`, `tradeActions`, `jpActions`, `profileActions`, `centeringActions`) a 49 formulářů. Na straně generovaného HTML se hledalo `data-action="…"`, `action('…'`, `iconAction('…'`, místní pomocné funkce (`item(…)` v `app.js`, `nextRow(…)` v `pack.js`, `seg(…)` v `features.js`), `data-form="…"` a `formModal(…, '…')`. Selektory typu `[data-action=…]` se jako generování nepočítaly.

- Bez tlačítka je jen pět akcí z oddílu 1.1.
- Bez formuláře je jen `proposal`. Formuláře `register` a `login` skládá `public/account.js:48` dynamicky. `wish-card`, `album`, `listing`, `track` a `grade` otevírá `formModal` v `app.js`.
- Žádné generované `data-action` není bez obsluhy.
- **Poznámka mimo zadání (není to mrtvý kód):** formuláře `v2-push-topics` (`public/v2-calendar.js:119`) a `v2-binder` (`public/v2-dex.js:196`) nemají obsluhu odeslání, reagují jen na `change` (`calendarChange` na řádku 355, `dexChange` na 315). Odeslání klávesou Enter by propadlo na konec `submitted()` v `app.js` (`close()`, toast „Uloženo“, `render(true)`).

### 1.5 Přepsané pohledy a aliasy cest

| Klíč | V `app.js` | Přepisuje `v2.js` | Stav |
|---|---|---|---|
| `trade` | `tradeView` z `features.js` | `:71` `tradesView` | verze z `features.js` je nouzová (1.2) |
| `grades` | `gradeView` z `features.js` | `:72` `gradingView` | totéž |
| `profile` | `profileView` | `:93` `profileView({ publicPanel })` | funkce je živá, jen obalená |
| `v2` | – | `:67–70` přesměruje na `#dashboard` | alias, ponechat kvůli starým odkazům |
| `v2-grading` | – | `:86`, totéž co `grades` | **není jen alias**: odkazují na něj `public/v2-copies.js:113` a `public/v2-grading.js:422` |
| `v2-trades` | – | `:87`, totéž co `trade` | **není jen alias**: `public/v2-trades.js:176`, `403`, `491`, `573` |
| `v2-trader` | – | `:92`, totéž co `collector` | čistý alias (jen komentáře), ponechat kvůli starým odkazům |

`productView`, `radarView`, `sourceInventoryView`, `adminView` a `tradePanels` z `features.js` jsou živé.

### 1.6 Soubory, které nikdo neimportuje

Mimo graf importů od `app.js` jsou jen tři soubory a všechny jsou živé:

- `public/sw.js` – registruje ho `app.js`.
- `public/theme.js` – načítá ho `<script>` v `index.html`.
- `public/v2-retired-sw.js` – `server/main.mjs:406` ho vydává jako `/v2/sw.js`.

Seznam shellu v `sw.js` odpovídá souborům v `public/`. Chybí v něm jen `sw.js` a `v2-retired-sw.js`, což je záměr. Nový `public/v2-grade-template.js` (z 18:36) už importuje `v2-grade-centering.js` a je v `sw.js:45`.

## 2. Server

### 2.1 Moduly

Všechny moduly jsou dosažitelné ze `server/main.mjs`. Výjimkou je `server/remote-import.mjs`, který používá jen `scripts/manage.mjs:18`, `87` (příkaz `import-url`) a `tests/core.test.mjs:150`. Je to nástroj pro příkazovou řádku, ne mrtvý kód. Server navíc importuje tři soubory z `public/`: `v2-trade-math.js`, `v2-grade-standards.js` a `v2-grade-score.js`.

### 2.2 Exporty

**Jistě mrtvé:**

- `installOffers` – `server/market-data.mjs:4–11`. Jediný výskyt v projektu. Tabulku `seller_offers` zakládá `server/schema.sql:85–90`. Riziko žádné.
- `resetTraitCache` – `server/v2/traits.mjs:80–82`. Jediný výskyt v projektu. Riziko žádné.
- `compatible` – `server/v2/imports.mjs:351–355`. Neexportovaná funkce s jediným výskytem. Riziko žádné. Soubor se dnes upravoval (import F0), je vhodné ověřit, že nejde o rozpracovanou věc.
- Nepoužitý import `readFileSync` – `server/main.mjs:2`.
- `export { PENALTY };` – `server/v2/grade-ai.mjs:322`. `PENALTY` z tohoto modulu nikdo neimportuje a import na řádku 12 slouží jen tomuto re-exportu. Soubor se právě upravuje, proto jen *pravděpodobně*.

**Exporty použité jen v testech:**

- `mappedProducts` – `server/cardmarket.mjs:59` (`tests/cardmarket.test.mjs:91`, `101`)
- `asChange` – `server/journal.mjs:152` (`tests/journal.test.mjs:40`, `tests/import-sources.test.mjs:120`)
- `addUserColumn` – `server/migrations.mjs:474` (`tests/migrations.test.mjs:67–70`). Žádná migrace ji nevolá.

**Exporty použité jen ze `scripts/`:**

- `PRODUCTS_URL` – `server/cardmarket-guide.mjs:4` (`scripts/match-cardmarket.mjs`)
- `reconcile` – `server/identification.mjs:110` (`scripts/reconcile-collector.mjs` a test)
- `fetchImport` – `server/remote-import.mjs:3`
- `databaseFile` – `server/db.mjs:8` (`scripts/manage.mjs`)

**Zbytečné exporty (použité jen uvnitř vlastního souboru):** `revoke` (`auth.mjs:40`), `guideDate` (`cardmarket-guide.mjs:19`), `effectiveCards`, `cardmarketRows`, `sourceFor` (`cardmarket.mjs:62`, `88`, `105`), `individualOffer` (`cardpeak.mjs:40`), `pageArgs` (`catalog.mjs:75`), `dailySource`, `snapshotFromCnb` (`cnb-fx.mjs:1`, `33`), `groupLinks`, `copyLinks` (`discover-offers.mjs:18`, `34`), `printingRow` (`importer.mjs:98`), `pruneJournal` (`journal.mjs:140`), `marketObservations` (`provider.mjs:1`), `READ_SYSTEM`, `READ_PROMPT` (`scan-ai.mjs:19`, `26`), `detectDelimiter` (`v2/csv.mjs:4`), `TYPES`, `TRAINERS` (`v2/dex.mjs:147–148`), `MODES` (`v2/goals.mjs:6`), `searchAll` (`v2/jp.mjs:205`), `statsOverview` (`v2/packstats.mjs:137`), `productExtra`, `productInfo` (`v2/products.mjs:14`, `111`), `HIGH_VALUE` (`v2/trust.mjs:7`), `hkdf` (`v2/webpush.mjs:12`) a většina funkcí v `v2/profile.mjs`, `v2/trades.mjs` a `v2/grade-ai.mjs`, které se jen registrují jako routy.

### 2.3 API routy bez volajícího v `public/` a `scripts/`

Prošlo se 141 rout (`server/main.mjs`, tabulky `register({…})` v `server/v2/*.mjs`, `journal`). Volání se hledala jako `api('cesta'`, `api('cesta?` a `/api/cesta`.

| Routa | Kde | Kdo ji volá | Jistota | Riziko odstranění |
|---|---|---|---|---|
| `POST admin/price` | `server/main.mjs:379–382` | nikdo (ani testy, ani dokumentace) | pravděpodobně mrtvá – nelze vyloučit ruční `curl` správce | nízké; `priceRow` zůstává pro `seed.mjs`, `price-history.mjs` a `manage.mjs` |
| `POST scan` | `server/main.mjs:188`, `scanCandidates` v `server/scan.mjs:264` | nikdo; klient používá `identify`, `scan-match`, `scan-ai`, `scan-printing` | pravděpodobně mrtvá | nízké |
| `GET pack`, `POST pack` | `server/main.mjs:216–217`, celý `server/packs.mjs` (66 řádků) | jen `tests/wishlist.test.mjs:56–66` | pravděpodobně mrtvé – `README.md:116`: „režim otevírání balíčků se nepoužívá“ | **střední**: tabulky `opened_packs` a `pack_pulls` dál čte `server/v2/packstats.mjs:91–103`, `168` a `server/albums.mjs:47`. Bez této routy nové balíčky nevzniknou a statistiky pracují jen se starými daty |
| `POST propose` | `server/main.mjs:359–362`, `propose` v `server/market.mjs` | klient jen z mrtvého formuláře (1.1); funkci volají `tests/core.test.mjs`, `copies.test.mjs`, `trades.test.mjs` | pravděpodobně mrtvá | střední: `settle` a `listing` jsou živé a starší návrhy se dál zobrazují (`public/v2-trades.js:133`) |
| `GET v2/trader` | `server/v2/trades.mjs:432`, `profilePublic` na `:405` | jen `tests/trades.test.mjs:188`, `194`; klient používá `v2/collector` | pravděpodobně mrtvá | nízké, s úpravou testu |
| `GET health` | `server/main.mjs:145` | `deploy/activate.sh:84` | **živá** (provoz) | – |
| `GET v2/health` | `server/v2/index.mjs:32` | `deploy/push-release.sh:34`, `scripts/smoke-v2.mjs:30` | **živá** (provoz) | – |
| `GET v2/grade-photo` | `server/v2/grade-reports.mjs:236` | adresu skládá server (`grade-reports.mjs:97`) a klient ji použije jako `src` | **živá** | – |

Opačný směr: jediné volání klienta bez routy je `scan-frame` (1.2).

## 3. `scripts/`

Release archiv (`scripts/build-release.mjs:31`) balí celé složky `scripts` a `data`. Historické skripty i nepoužívaná data proto jdou na server.

### 3.1 Součást release a nasazení

| Skript | Odkud se volá |
|---|---|
| `build-release.mjs` | `deploy/push-release.sh`, `deploy/activate.sh`, `README.md`; spouští testy a `check-release.mjs` |
| `check-release.mjs` | `build-release.mjs`, `tests/v2-serving.test.mjs` |
| `check-card-images.mjs` | `deploy/activate.sh:30` |
| `manage.mjs` | `package.json` (`backup`), `deploy/activate.sh:56`, 10× v `README.md` |

### 3.2 Opakovatelné sestavení dat (živé nástroje, dokumentované v `README.md` nebo `ZDROJE.md`)

- **Katalog:** `fetch-catalog-sources.mjs`, `build-catalog.cjs`, `tcgdex-literals.cjs`, `catalog-sources.cjs`, `build-market-ids.cjs`, `build-products.cjs`, `build-product-extra.mjs`, `product-contents.mjs`, `build-offline.mjs`
- **Doplňky katalogu:** `build-card-traits.mjs`, `build-card-types.mjs`, `build-set-totals.mjs`, `build-jp-catalog.mjs`, `build-pull-rates.mjs`, `build-import-aliases.mjs`
- **Obrázky:** `fetch-card-originals.mjs`, `build-card-images.py`, `build-set-logos.py`, `fetch-set-symbols.mjs`
- **Ceny:** `sync-tcgcsv.mjs`, `sync-cardmarket.mjs`, `match-cardmarket.mjs`, `backfill-price-history.mjs`, `refresh-market.mjs`
- **Historie:** `history-sources.mjs` → `history-dates.mjs` → `history-jp.mjs` → `history-model.mjs` + `history-examples.mjs` → `check-history.mjs` → `build-history.mjs`

### 3.3 Kontrolní a měřicí nástroje

| Skript | Odkazy | Poznámka |
|---|---|---|
| `browser-check.mjs` | `README.md`, `HISTORIE-plan.md`, `KATALOG-POKRYTI.md` | živý |
| `benchmark.mjs` | `README.md`, `KATALOG-POKRYTI.md` | živý |
| `measure-import.mjs` | jen `MIGRACE-PLAN.md` | živý, vznikl dnes |
| `smoke-v2.mjs` | **žádný** (README, `package.json`, `deploy/`, jiné skripty) | živý nástroj po nasazení, jen nedokumentovaný; název je zbytek po V2 |
| `wiki-screens.mjs` | **žádný** | vznikl dnes v 18:25, plní `wiki/screenshots/` |
| `build-species.mjs` | **žádný** | jediný generátor `data/species.json.gz`; ponechat a doplnit do `ZDROJE.md` |

### 3.4 Jednorázové a historické

| Skript | Odkazy | Jistota | Riziko odstranění |
|---|---|---|---|
| `read-tcg-collection.py` | jen `MIGRACE-WORKERY-ZADANI.md:144` (jako vzor logiky) | pravděpodobně historický (převod prvního profilu z TCG Collector, 21. 11.) | nízké |
| `provision-profile.mjs`, `import-profile.mjs`, `reconcile-collector.mjs` | jen `deploy/activate.sh:89–95`, podmíněně při zadaném `$verifier`, `$collection`, `$collector` | jednorázová migrace prvního sběratele, ale stále zapojená do `activate.sh` | **střední**: odstranit lze jen spolu s úpravou `activate.sh` a s rozhodnutím o `reconcile` v `server/identification.mjs:110` |
| `distribution/` (`README.md`, `distribution.py`, `reproduce.py`, `read-source.cjs`, `lock.json`, `inputs.json.gz`, `reference-prints.json.gz`) | nikdo mimo složku | jistě jednorázový převod z 21. 11. Výstupy `data/verified-prints.json` a `data/distribution-review.json.gz` dál čte `build-catalog.cjs:517`, `527`, `582`, `782` | nízké pro běh; je to doklad původu 940 tisků, vhodné ponechat nebo přesunout mimo release |

## 4. `data/`

### 4.1 Nečte žádný kód

| Soubor | Doklad | Jistota | Riziko odstranění |
|---|---|---|---|
| `set-art-sources.json` (20 kB) | název má 0 výskytů v `server/`, `scripts/`, `public/`, `tests/`, `deploy/`. Zmiňují ho jen `ZDROJE.md:80`, `HISTORIE-H0.md:151`, `HISTORIE-H1.md:75`, `HISTORIE-podklady.md:248` | jistě ho nečte kód | **neodstraňovat** – je to evidence původu 69 log (licenční doklad) |
| `PokeAPI-LICENSE.txt`, `TCGdex-LICENSE.txt` | jen komentáře v `build-species.mjs` a `build-card-traits.mjs` | jistě je nečte kód | neodstraňovat (licence) |

### 4.2 Čte jen sestavení, server ne

| Soubor | Kdo ho čte |
|---|---|
| `set-logos.json` | `build-catalog.cjs:45`, `browser-check.mjs:143`; zapisuje `build-set-logos.py` |
| `history-curated.json`, `history-jp.json`, `history/dates.json`, `history/sources/2026-11-22/` | `history-model.mjs`, `history-dates.mjs`, `history-jp.mjs`, `build-history.mjs` |
| `verified-prints.json`, `distribution-review.json.gz` | `build-catalog.cjs` |

Pro běh serveru nejsou potřeba, ale bez nich nejde katalog a Historii sestavit znovu. Ponechat.

### 4.3 Čte server za běhu (ověřeno jménem souboru)

- **Přes smyčku `name + '.json.gz'` v `server/seed.mjs:196`:** `catalog`, `collector`, `card-images`, `retail`, `market`, `products`, `tcgcsv`, `cardmarket`.
- **Přímo v `seed.mjs`:** `origin-products.json`, `catalog-products.json.gz`, `release-dates.json` (`:59–64`, `:230`).
- **Ostatní moduly:**
  - `card-origin-rules.json.gz`, `origin-promos.json` – `card-origins.mjs:5–6`
  - `card-traits.json.gz`, `card-types.json.gz`, `species.json.gz`, `import-set-aliases.json` – `v2/traits.mjs`, `v2/dex.mjs`
  - `cardmarket-ids.json.gz`, `cardmarket-products.json.gz` – `cardmarket.mjs`
  - `market-ids.json.gz`, `market-ids-exact.json.gz`, `price-history.json.gz` – `price-history.mjs:68`, `140`, `145`
  - `jp-catalog.json.gz` – `v2/jp.mjs`
  - `product-extra.json.gz` – `v2/products.mjs`
  - `pull-rates.json`, `pack-studies.json` – `v2/packstats.mjs:27`, `pack-study.mjs:3`
  - `grading-prices.json` – `v2/grading.mjs`
  - `calendar.json` – `v2/calendar.mjs`
  - `set-symbols.json` – `catalog.mjs`
  - `set-totals.json` – `scan.mjs` a `deploy/scan-service`
  - `fixing.json` – `portfolio.mjs:11`, `wishlist.mjs:8`, `v2/value.mjs:13`

V `data/` není žádný soubor, který by šel bezpečně smazat jako mrtvý.

## 5. `tests/`

- Všechny statické i dynamické importy v testech vedou na existující soubory a existující exporty. Žádný test netestuje smazaný modul.
- Pomocné soubory jsou použité: `grade-synthetic.mjs` ve čtyřech testech (`grade-cv`, `grade-quality`, `grade-template`, `grade-wear`), `push-helpers.mjs` ve dvou (`push`, `webpush`).
- Všech šest složek v `tests/fixtures/import/` čte `tests/import-sources.test.mjs:33`. `SOURCE.md` je dokument.

**Testy, které drží při životě kód bez produkčního volajícího:**

| Test | Co testuje | Souvisí s |
|---|---|---|
| `wishlist.test.mjs:56–66` | `packAction`, `packView` | režim otevírání balíčků (2.3) |
| `trades.test.mjs:188`, `194` | routa `GET trader` | 2.3 |
| `core.test.mjs:13`, `copies.test.mjs:10`, `trades.test.mjs:10` | `propose` | 2.3; `settle` a `listing` jsou živé |
| `migrations.test.mjs:67–70` | `addUserColumn` | pomocná funkce jen pro test (2.2) |
| `cardmarket.test.mjs:91`, `101` | `mappedProducts` | 2.2 |

**Nepoužité importy:** `tests/grade-cv.test.mjs:6` (`CARD_MM`), `tests/products-packs.test.mjs:3` (`readFileSync`).

`tests/v2-serving.test.mjs` má název po V2, ale testuje živé přesměrování `/v2/*` a odcházející worker. Ponechat.

## 6. Duplicity, zbytky po V1/V2, poznámky

### 6.1 Stejné nebo skoro stejné pomocné funkce – frontend

| Helper | Výskyty | Poznámka |
|---|---|---|
| `go(name, q)` (nastaví hash, když se liší) | `v2-collect.js:62`, `v2-dex.js:23`, `v2-jp.js:5`, `v2-grading.js:11`, `v2-trades.js:8`; šestá kopie je `nav` uvnitř `submitted()` v `app.js` | čtyři kopie jsou totožné, `v2-collect` navíc vrací boolean |
| `say(err)` a místní mapa `errors` | `v2-copies.js:58/73`, `v2-collect.js:33/55`, `v2-value.js:33/39`, `v2-calendar.js:251/257`, `v2-grading.js:15/24`, `v2-trades.js:40/50`, `v2-grade-centering.js:53/65` | stejný vzor jako `message(err)` a `errors` v `ui.js:185–228`; sedm kopií záložní věty „Akci se nepodařilo dokončit“ |
| `fail(form, err)` | `v2-collect.js:57`, `v2-copies.js:260` | totožné až na `form?.` |
| `shrink(file)` (zmenšení fotky přes canvas) | `v2-copies.js:244`, `v2-collect.js:744` | stejná kostra, jiné limity (1400 px a 0,95 MB proti 2200 px a 2 MB) |
| `note(n)` | `v2-calendar.js:34`, `v2-grading.js:10` | totožné |
| `ORIGINS` | `pack.js:31`, `v2-copies.js:50`; serverový seznam `server/v2/copies.mjs:9` | různé popisky téže volby, `pack.js` nemá `other` |
| `CONDITIONS` | `v2-copies.js:28`, `v2-trades.js:39` | |
| `printLabel(p)` | `identify.js:33`, `v2-collect.js:68`; stejný výraz `[p.variant, p.edition].filter(Boolean).join(' · ')` je 3× v `app.js` | |
| `cur()` | `v2-dex.js:5` (USD/CZK), `v2-jp.js:4` (EUR/CZK), `v2-value.js:28` | tři pravidla pro výchozí měnu |
| `czk(n)` | `v2-profile.js:6`, `v2-trades.js:7` | liší se zaokrouhlením a prázdnou hodnotou |
| `pctText` | `v2-products.js:23`, `v2-grading.js:9` | |
| `pct` | `v2-grade-centering.js:1509`, `ui.js:37` | stejné jméno, jiný význam |
| `signed` | `journal.js:27`, `v2-value.js:30` | |
| Procenta přes `Intl.NumberFormat` | `features.js:83`, `features.js:128` (`pctf`) | |
| `EDGES` | `v2-grade-cv.js:751`, `-quality.js:17`, `-wear.js:8`, `-centering.js:32`, `-template.js:11` | pětkrát táž konstanta |
| `median(arr)` | `v2-grade-cv.js:27`, `-quality.js:18`, `-wear.js:13` | |
| `hull(points)` | `live-scan.js:465`, `v2-grade-cv.js:148` | |
| `rectify` | `live-scan.js:307` (z videa), `v2-grade-cv.js:732` (z fotky) | různé vstupy, stejný účel |

### 6.2 Dvě implementace téhož

- **Dlaždice karty:** `cardTile()` v `public/ui.js:687–785` a vlastní `<article class="tile" …>` ve `public/v2-profile.js:147–167` (veřejný profil, bez rychlého přidání). Obě staví stejnou strukturu `tile-link` / `tile-art` / `tile-shine` / `tile-qty` / `tile-body`.
- **Stránka Výměny a Grading:** `features.js` proti `v2-trades.js` a `v2-grading.js` (1.2).
- **Volání Ollama na serveru:** `base()`, `chat()` a `ask()` jsou třikrát – `server/scan-ai.mjs:13`, `106`, `118`; `server/v2/grade-ai.mjs:26`, `123`, `135`; `server/v2/import-ai.mjs:9`. Dokumenty počítají se společným `server/ollama.mjs` (`design/GRADING-AI.md`) nebo `server/ai/ollama.mjs` (`design/SKENER-AI.md`). Ani jeden neexistuje.
- **Kurzy:** `fixing.json` se načítá třikrát do vlastní proměnné `fx` (`server/portfolio.mjs:9–11`, `server/wishlist.mjs:8`, `server/v2/value.mjs:10–13`).
- **Další serverové duplicity:**
  - `dataDir()` 4× – `cardmarket.mjs:21`, `price-history.mjs:12`, `scan.mjs:10`, `v2/traits.mjs:8`
  - `money(amount, currency, to)` 2× totožně – `v2/grading.mjs:26`, `v2/grade-reports.mjs:223`
  - `round` 4× – `cardmarket-guide.mjs:8`, `v2/grading.mjs:31`, `v2/packstats.mjs:20`, `v2/value.mjs:25`
  - `escapeLike` 2× – `catalog.mjs:81`, `history.mjs:6`
  - `natural` 2× – `v2/goals.mjs:7`, `v2/dex.mjs:10`
  - `norm` 4× – `scan.mjs:11`, `v2/grading.mjs:125`, `v2/imports.mjs:58`, `v2/products.mjs:22`
  - `fold` 4× – `cardpeak.mjs:30`, `v2/calendar.mjs:117`, `v2/import-vocab.mjs:5`, `v2/jp.mjs:17`
  - `numberKey` 2× – `scan.mjs:19`, `v2/imports.mjs:158`
  - `cur(q)` 2× – `v2/dex.mjs:298`, `v2/jp.mjs:253`
- **Python:** `research/scan-ml/cc_decide.py` a `cc_onnx.py` jsou bajt po bajtu shodné s `deploy/scan-service/cc_decide.py` a `cc_onnx.py` (`cmp`).

### 6.3 Zakomentovaný kód a poznámky TODO / FIXME / HACK

V `public/`, `server/`, `scripts/`, `tests/` a `deploy/` není žádné `TODO`, `FIXME`, `HACK`, `XXX`, `WIP` ani `deprecated`. Zakomentovaný kód se nenašel.

### 6.4 Zbytky po rozdělení V1/V2

| Zbytek | Kde | Doporučení |
|---|---|---|
| `/v2` a `/v2/*` → 301 na `/` | `server/main.mjs:401–409` | **ponechat kvůli starým odkazům** (záložky, PWA nainstalovaná z `/v2/`) |
| `/v2/sw.js` → `public/v2-retired-sw.js` | `server/main.mjs:406` | **ponechat**, dokud existují prohlížeče se starým workerem a push odběrem |
| `adoptPush()` | `public/v2-calendar.js:53`, volá `public/v2.js:48` | **ponechat** ze stejného důvodu; odstranit společně s odcházejícím workerem |
| Mazání cache `pokelandia-v2-shell-*` a přepis `/v2…` v `notificationclick` | `public/sw.js:76`, `123–127` | **ponechat kvůli starým odkazům** (stará oznámení) |
| `#v2` → `#dashboard` | `public/v2.js:46` a `:67–70` | ponechat; je to dvakrát totéž (v `init()` i jako pohled `v2`), **jednu z cest lze odstranit** |
| Alias `v2-trader` | `public/v2.js:92`, `104` | ponechat kvůli starým odkazům |
| Cesty `v2-grading`, `v2-trades` | `public/v2.js:86–87` | nejsou jen aliasy (1.5); odstranit lze až po přepsání vnitřních odkazů |
| `import('./v2.js').catch(() => null)` a vrstva `ext.*` | `public/app.js:452` a všechna `ext.` | **lze zjednodušit** na statický import; pak odpadnou nouzové pohledy (1.2) |
| `process.env.POKELANDIA_V2 !== 'off'` | `server/v2/index.mjs:44` | **lze odstranit**: proměnnou nenastavuje nic v `deploy/` ani v `README.md` |
| `edition: 'v2'` v odpovědi health | `server/v2/index.mjs:36` | ponechat, dokud ho kontroluje `scripts/smoke-v2.mjs:30` |
| Kontrola neexistence `public-v2/` | `scripts/check-release.mjs:17` | lze odstranit, ale je levná |
| Názvy `scripts/smoke-v2.mjs`, `tests/v2-serving.test.mjs`, konfigurace `pokelandia-v2`, `-v1ux`, `-one` | – | kosmetické |
| Komentáře „V2 collector edition“, „V1 endpoints stay unchanged“ | `server/v2/index.mjs:1–2`, `public/v2-products.js:1` | lze přepsat |

### 6.5 Archivy a pracovní zbytky mimo kód

- `design/archiv/` (13 MB): osm archivů `.tar.gz` a dvě **rozbalené** kopie kódu – `pred-sjednocenim-20261122-1405/` (2 MB, včetně `public-v2/`, `server/`, `scripts/`, `tests/`) a `pred-importem-F0-20261122-1722/` (164 kB). Kód na ně neodkazuje a v release nejsou. Zkreslují ale každé hledání přes celý projekt. Jistě historické, riziko odstranění žádné. Projekt není v Gitu, takže jde o jediné zálohy, a rozhodnutí je na vlastníkovi.
- `research/scan-ml/__pycache__/` – mezipaměť Pythonu.
- `wiki/screenshots/2026-11-22-pred/` (23 MB) – dnešní výstup `wiki-screens.mjs`, živý.

## 7. `.claude/launch.json`

Stav k 21:07. Soubor byl v 21:03 upraven jinou relací.

| Konfigurace | Port | Databáze | Existuje? |
|---|---|---|---|
| `pokelandia` | 4173 | výchozí `runtime/pokelandia.sqlite` | ano |
| `pokelandia-dev` | 4180 | `…/98d6293f-…/scratchpad/db/dev.sqlite` | **ne** (chybí i složka) |
| `pokelandia-v2` | 4190 | `…spare-8SAuhu/1cf84234-…/scratchpad/v2-dev.sqlite` | **ne** |
| `pokelandia-catalog` | 4200 | `…/4feb8706-…/scratchpad/work/real.sqlite` | **ne** |
| `pokelandia-history` | 4210 | `…spare-WoHLEQ/b32b1753-…/scratchpad/history-dev.sqlite` | **ne** |
| `pokelandia-v1ux` | 4220 | `…/112f4d8e-…/scratchpad/v1ux.sqlite` | **ne** |
| `pokelandia-scan` | 4240 | `…/98d6293f-…/scratchpad/scan-test.sqlite` | **ne** (složka existuje, soubor ne) |
| `pokelandia-journal` | 4250 | `…spare-J9L03z/9bee401b-…/scratchpad/journal-dev.sqlite` | **ne** |
| `pokelandia-cardmarket` | 4260 | `…spare-LIdaKj/bcb35dac-…/scratchpad/verify-final.sqlite` | **ne** |
| `pokelandia-one` | 4270 | `…spare-og0KbM/ba817425-…/scratchpad/one.sqlite` | **ne** |
| `pokelandia-profile` | 4280 | `…/3a692164-…/scratchpad/profile-dev.sqlite` | **ne** |
| `pokelandia-import` | 4310 | `…/d6905bfd-…/scratchpad/real.sqlite` | **ne** |
| `pokelandia-grading` | 4330 | `…/cadc667f-…/scratchpad/db/grading.sqlite` | ano |
| `pokelandia-polish` | 4340 | `…/a078f125-…/scratchpad/db/polish.sqlite` | ano |

- **11 ze 14 konfigurací míří na neexistující databázi.** Jistě zastaralé, riziko odstranění žádné.
- Konfigurace přesto nastartují. `server/db.mjs:11–12` chybějící složku i soubor vytvoří (`mkdirSync(…, { recursive: true })`, `openSync(…, 'a')`) a `seed()` naplní prázdnou databázi katalogem. Vývojář tak nedostane chybu, jen prázdnou sbírku.
- `pokelandia-v2` používá port 4190, o kterém `scripts/smoke-v2.mjs:6` píše „Avoid port 4190: fetch blocks it“.
- `~/.config/pokelandia/ollama.env`, na který odkazují `-scan`, `-import` a `-grading`, existuje.

## 8. Dokumenty v kořeni projektu

| Soubor | Popis | Odhad |
|---|---|---|
| `README.md` (145 ř., 18:18) | popis aplikace, spuštění, provoz, příkazy | **živý** |
| `ZDROJE.md` (141 ř., 17:26) | původ a licence dat, postup sestavení katalogu | **živý**; jde do release |
| `MIGRACE-PLAN.md` (200 ř., 18:18) | plán převodu sbírek z jiných služeb | **živý** (F0 hotovo, další fáze otevřené). Odkazuje na neexistující `data/import-guides.json` |
| `MIGRACE-WORKERY-ZADANI.md` (263 ř., 17:41) | zadání pro agenta: importní workery na VPS | **živý, nezrealizovaný**. Odkazuje na budoucí `server/import-worker/`, `deploy/pokelandia-import.service`, `public/v2-onboarding.js`, `tests/fixtures/import/mail/` |
| `KATALOG-POKRYTI.md` (138 ř., 11:39) | výsledek rozšíření katalogu na všechny anglické éry | historický výsledek. Úvod („Nic není nasazené ani commitnuté“) už neplatí |
| `HISTORIE-plan.md` (388 ř., 06:45) | plán stránky Historie, etapy H0–H… | historický s živým zbytkem. Zmiňuje `public-v2/v2.js`, `public-v2/sw.js` a `data/history-catalog-dates.json`, které neexistují |
| `HISTORIE-podklady.md` (249 ř.) | rešerše faktů pro Historii se zdroji | historický podklad; hodnotný jako evidence zdrojů |
| `HISTORIE-H0.md` (157 ř.) | výsledek etapy H0 (kurace dat) | historický; věta „Kód stránky zatím nevznikl“ neplatí |
| `HISTORIE-H1.md` (76 ř.) | výsledek etapy H1 (sestavení dat) | historický |
| `STRATEGIE-SBERATEL.md` (101 ř., 03:59) | strategie sběratelských funkcí „V2“ | zčásti zastaralý: popisuje V2 na `/v2/` a přepínač V1/V2, což sloučení zrušilo |
| `MONETIZACE.md` (139 ř., 03:59) | rozbor variant monetizace | strategický podklad; stále platný, bez vazby na kód |
| `POKEMON-HUB-VIZE.md` (55 ř., 02:48) | odložená širší vize hubu | odložený, sám se tak označuje |
| `POKEMON-COLLECTOR-VPS-plan.md` (63 ř., 21. 11.) | původní zadání pro agenta na VPS (archiv katalogu a obrázků, CardCorpus) | **historický**; nejstarší dokument, práce je hotová |
| `Pokelandia-zadani.docx` (42 kB, 21. 11.) | původní zadání projektu | historický podklad (nečteno) |
| `Pokelandia-technicka-priloha.docx` (42 kB, 21. 11.) | technická příloha zadání | historický podklad (nečteno) |
| `Pokelandia-zadani-komplet.pdf` (186 kB, 21. 11.) | zadání a příloha v jednom PDF | historický podklad (nečteno); zřejmě duplikuje oba `.docx` |

Další odkazy na neexistující cesty jsou v `design/`: `design/GRADING-AI.md` (`public/v2-grade-ai.js`, `server/ollama.mjs`, `public/assets/vendor/`), `design/SKENER-AI.md` (`server/ai/ollama.mjs`) a `design/SKENER-MODEL.md` (`public/vendor/`).

## Jak byla inventura provedena

- **Exporty:** pro každý `export` se spočítaly výskyty jména jako celého slova ve vlastním souboru a zvlášť v `public/`, `server/`, `scripts/` (včetně `deploy/`) a `tests/`. Kandidáti se pak ručně ověřili přes `grep -n`.
- **Místní funkce a importy:** deklarace, jejichž jméno má v souboru jediný výskyt mimo komentářové řádky. Importované jméno, které se v souboru jinde nevyskytuje.
- **Dynamika:** jediné dynamické importy v aplikaci jsou `import('./v2.js')` (`public/app.js:452`) a `import('/assets/ocr/tesseract.esm.min.js')` (`public/scan-flow.js:74`). Dynamicky skládané cesty API jsou `api(k, b)` pro `register`/`login` (`public/app.js`) a `api(path, …)` v `public/journal.js:272`, `282`. Dynamicky skládané názvy datových souborů jsou jen v `server/seed.mjs:196`.
- **Co ověřeno není:** nic nebylo spuštěno. Mrtvé selektory v CSS a obsah `public/assets/` se nezkoumaly. U souborů upravovaných během inventury (`v2-grade-*`, `v2-grading.js`, `ui.js`, `server/v2/grade-ai.mjs`, `grade-reports.mjs`) mohou být nálezy součástí rozpracované práce jiné relace.
