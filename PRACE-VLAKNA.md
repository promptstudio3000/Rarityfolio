# Jak pracujeme na Rarityfoliu ve více vláknech

Platí od 29. 11. 2026. Repozitář: `promptstudio3000/Rarityfolio`, hlavní větev `main`.
Pracovní kopie na Macu: `~/WORK/AI-PROJECTS/_FINALS/rarityfolio`. Složka `POKEMON-COLLECTOR`
je stará Pokelandia, zůstává beze změny a do ní se nepíše.

## Větve a PR

- Do `main` se necommituje přímo. Každé vlákno má vlastní větev a vlastní PR.
- Název větve: `<oblast>/<krátký-popis>`, např. `rename/rarityfolio`, `f1/prepinac`, `mtg/h0-h1`,
  `market/zjednoduseni`, `ios/capacitor`, `appstore/priprava`.
- PR je malý a dělá jednu věc. Velkou práci rozdělit na víc PR za sebou.
- Před PR: `npm test` prochází. Pokud vlákno mění UI, přiloží snímky (`scripts/wiki-screens.mjs`).
- Před mergem rebase na aktuální `main`. Merguje Lubos, nebo vlákno po jeho výslovném souhlasu.

## Pořadí

1. **Přejmenování na Rarityfolio** jde první jako rychlý PR, protože sahá do skoro všech souborů.
   Ostatní vlákna zakládají větve až z `main` po jeho mergi (do té doby jen návrhy a data mimo kód).
2. Potom paralelně F1, Magic, Market, iOS a App Store.

## Kdo vlastní které soubory

| Vlákno | Vlastní (smí měnit volně) | Sdílené (měnit jen nutné minimum, v PR to zmínit) |
|---|---|---|
| Přejmenování | názvy, `package.json` name, texty, `deploy/` (doména `rarityfolio.promptstudio3000.com`) | vše, ale jen záměny názvů |
| F1 přepínač a vlastní sbírka | nové `server/collections*.mjs`, `public/collections*.js`, migrace **21** | `public/app.js` (`navSections`), `ui.js`, `tokens.css`, `app.css`, `sw.js` |
| Magic H0+H1 | nové `server/mtg*.mjs`, `scripts/mtg-*.mjs`, `data/mtg*` (bez migrace) | `server/catalog.mjs`, `server/cardmarket.mjs`, `server/migrations.mjs` |
| Market a navigace | `public/v2-trades.js`, Market části `views.js`, `v2.css` | `app.js`, `index.html`, `app.css` |
| iOS obal (Capacitor) | nová složka `ios/`, `capacitor.config.*` | `package.json` (závislosti), `public/index.html` (meta) |
| Nahlašování a blokování (D) | nové `server/v2/safety.mjs`, `public/v2-safety.js`, `tests/safety.test.mjs`, migrace **22** | `server/v2/{market-hub,market-geo,trades,profile,trust}.mjs`, `server/market.mjs`, `server/lots.mjs`, `public/v2-trades.js`, `v2-profile.js`, `lot-view.js`, `v2.js`, `features.js`, `app.js` (záložka Moderace), `app.css`, `sw.js` (jen seznam souborů) |
| Mince (katalog, Chybí mi, skener) | nové `server/coins*.mjs`, `scripts/coins-*.mjs`, `data/coins*`, `tests/coins*.test.mjs` (bez migrace) | `server/collections.mjs` (preset `coins`, `catalog_ref`), `public/collections-views.js`, `collections.css`, `ui.js` (ikona `coin`) |
| App Store příprava | `docs/appstore/`, ikony a texty pro obchod | `public/assets/` ikony |

Pravidla pro sdílené soubory:

- **Migrace:** každé vlákno má přidělené číslo (výše). Další číslo si vyžádá v projektu, nepřiděluje si ho samo.
- **`public/sw.js`:** verzi cache (`shell-NN`) nezvedá větev, zvedá se až při mergi do `main`.
- **`public/app.js` a `app.css`:** přidávat nové funkce a bloky, neformátovat ani nepřesouvat cizí kód.

## Co do gitu nepatří

Viz `.gitignore`: `runtime/` (databáze, releasy, cache), `node_modules/`, obrázky karet
`public/assets/card-fronts/` (stahují se skripty, na server jdou zvlášť přes `build-release.mjs --with-fronts`),
`wiki/screenshots/`. Žádné klíče, tokeny ani `.env`.
