# Architektura

Pokelandia je jedna aplikace na adrese `/`: server v Node.js 24 bez závislostí, databáze SQLite (`node:sqlite`) a frontend z čistých ES modulů bez sestavovacího kroku. Dřívější edice „V2" je sloučená; názvy `v2-*`, `/api/v2/` a `server/v2/` zůstaly jen kvůli starým odkazům a nejsou to oddělené verze.

## Složky

| Složka | Obsah |
|---|---|
| `public/` | Frontend: `index.html`, styly, ES moduly, service worker. `public/assets/` drží obrázky (2,3 GB, hlavně `card-fronts/`). |
| `server/` | HTTP server (`main.mjs`), databáze (`db.mjs`, `schema.sql`, `migrations.mjs`) a moduly funkcí. `server/v2/` jsou sběratelské funkce. |
| `data/` | Zabalená katalogová a cenová data, která server při startu nahraje do databáze. |
| `scripts/` | Sestavení dat (`build-*`), stahování zdrojů (`fetch-*`, `sync-*`), správa (`manage.mjs`), vydání (`build-release.mjs`, `check-release.mjs`), zkoušky v prohlížeči (`browser-check.mjs`, `smoke-v2.mjs`) a snímkování (`wiki-screens.mjs`). |
| `tests/` | 41 souborů testů pro `node --test` (203 testů). |
| `deploy/` | Aktivace vydání na serveru (`activate.sh`, `push-release.sh`), jednotka systemd, Caddy, služba rozpoznávání `scan-service/`. |
| `design/` | Design systém, plány skeneru a AI gradingu, `archiv/` se zálohami kódu před většími zásahy. |
| `runtime/` | Místní databáze, archivy vydání, stažené cenové archivy, modely skeneru. Není součást vydání. |
| `wiki/` | Tato dokumentace, snímky a recenze. |

## Frontend

Vstup je `public/index.html` → `app.js`. Ten při startu načte `v2.js` a sloučí jeho navigaci, obrazovky, akce a formuláře.

- **Směrování.** Hash routy `#nazev?parametry`. `route()` a `href()` jsou v `ui.js`. Mapa obrazovek je v `render()` v `app.js` a ve `views()` ve `v2.js`. Úplný seznam je v [obrazovky.md](obrazovky.md).
- **Vykreslení.** Obrazovka je funkce, která vrátí HTML řetězec. `render()` ho vloží do `<main>`. Pomalé obrazovce se po 140 ms ukáže skeleton.
- **Události.** Jeden posluchač kliknutí v `app.js` čte `data-action`. Vlastní akce řeší `switch` v `app.js`, ostatní objekt `actions` z `v2.js`. Formuláře mají `data-form` a stejný princip.
- **UI kit.** `ui.js` skládá všechny komponenty (`pageHead`, `cardTile`, `modal`, `toast`, `segmented`, `empty`, `tip` …). Nová obrazovka má vystačit s nimi a s třídami z `app.css`.
- **Styly.** `tokens.css` (barvy, rozměry, pohyb), `app.css` (komponenty a obrazovky), `v2.css` (sběratelské obrazovky), `v2-grade.css` (grading).
- **Stav.** Objekt `state` v `ui.js` (uživatel, jazyk, číselníky). Volby prohlížeče jsou v `localStorage`: `poke-theme`, `pokelandia-lang`, `poke-album`, `poke-rail`, `poke-nav-closed`, `poke-tips`, `poke-tips-closed`.
- **Texty.** `t('česky', 'anglicky')`. Česky se uživateli tyká.

### Přechody mezi obrazovkami a paměť posunu

Kód je v `app.js` (oddíl „Page transitions and scroll memory") a na konci `app.css` (oddíl „Page transitions").

- Každý záznam historie nese pořadové číslo v `history.state.i`. Návrat na nižší číslo je krok zpět.
- Při kroku zpět nebo vpřed se obrazovka vrátí na pozici, kde ji uživatel opustil. Pozice se obnoví až po vykreslení skutečného obsahu, ne skeletonu.
- Výměna obsahu běží přes View Transitions API. Typ určuje `trackNavigation()`: `forward` (seznam → detail, posun zprava), `back` (návrat z detailu, posun opačně), `fade` (přepnutí sekce). Změna filtru na téže obrazovce přechod nemá.
- Které routy jsou „detail", říká množina `DETAIL` v `app.js`. Novou detailní routu do ní přidej.
- Horní lišta, spodní lišta a postranní panel mají během přechodu vlastní vrstvu a nehýbou se.
- Prohlížeč bez View Transitions a nastavení „omezit pohyb" dostanou okamžitou výměnu.

### Rady pro prvo-uživatele

`pageHead({ hint: ['klic', 'věta'] })` vykreslí pod nadpisem jednu větu, která říká, co se na obrazovce dá dělat. Rada jde zavřít křížkem (uloží se klíč), toast pak nabídne „Skrýt všechny". Přepínač je v Profilu → Nastavení → Rady pro začátek; zapnutí vrátí i jednotlivě zavřené rady. Pravidla psaní jsou v design systému.

## Server

`server/main.mjs` obsluhuje statické soubory, API pod `/api/` a veřejný profil `/u/<jméno>`. Každý POST sběratele prochází přes `journaled()` z `journal.mjs`, takže jde vrátit v Historii změn.

| Oblast | Moduly |
|---|---|
| Účty a relace | `auth.mjs` |
| Katalog a sbírka | `catalog.mjs`, `seed.mjs`, `albums.mjs`, `collector-catalog.mjs`, `card-origins.mjs` |
| Ceny a hodnota | `market.mjs`, `market-data.mjs`, `cardmarket.mjs`, `price-history.mjs`, `portfolio.mjs`, `cnb-fx.mjs` |
| Skener | `scan.mjs`, `scan-ai.mjs`, `scan-match.mjs`, `identification.mjs` |
| Wishlist a nabídky | `wishlist.mjs`, `discover-offers.mjs`, `retail.mjs` |
| Sběratelské funkce | `server/v2/`: kusy, cíle, importy, hodnota, Pokédex, kalendář a push, grading, výměny, japonské karty, produkty a balíčky, veřejný profil |
| Schéma | `schema.sql` (základ) a číslované kroky v `migrations.mjs` |

Server běží v produkci na starší verzi SQLite než vývojový počítač. Nové SQL proto před vydáním ověř testy přímo na serveru (podrobnosti má koordinační relace vydání).

## Data a ceny

Soubory v `data/` vznikají skripty `scripts/build-*` ze stažených zdrojů a server je při startu nahraje, pokud se změnila jejich verze. Zdroje a licence popisuje [ZDROJE.md](../ZDROJE.md).

Ceny mají měnu svého zdroje: TCGplayer v USD, Cardmarket v EUR. Detail karty ukazuje původní částku a zdroj (`price-view.js` částky nepřevádí). Dlaždice karet a žebříčky ukazují přepočet do jedné měny se znakem „≈": Kč v českém rozhraní, USD v anglickém. Kurz je denní fixing ČNB, který server posílá v `/api/options` jako `fx` (`fxRates()` v `portfolio.mjs`); převod dělají `approx()`, `inShown()` a `byShownValue()` v `ui.js`. Když čerstvý kurz není, zůstane částka v měně zdroje. Souhrny hodnoty sbírky převádí server (`cnb-fx.mjs`).

## Testy

- `npm test` spustí jednotkové a HTTP testy.
- `scripts/browser-check.mjs` projde hlavní scénáře v prohlížeči na desktopu, telefonu a tabletu.
- `scripts/smoke-v2.mjs URL` je kouřový test běžící instance (jen čte).

## Offline a service worker

`public/sw.js` drží seznam souborů aplikace (`shell`) a název cache. Soubory bere ze sítě a při výpadku z cache. Nový modul v `public/` přidej do `shell` a zvyš číslo cache; test `v2-serving.test.mjs` hlídá, že seznam odpovídá skutečným modulům.

## Vydání

`node scripts/build-release.mjs` spustí testy a zabalí vydání do `runtime/releases/`. Na server ho posílá `deploy/push-release.sh`, `deploy/activate.sh` ho aktivuje a při chybě vrátí předchozí. Nasazení vždy schvaluje uživatel a pořadí vydání hlídá koordinační relace.
