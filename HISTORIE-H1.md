# Historie · výsledek H1 (sestavení dat)

Stav k 22. listopadu 2026. Etapa H1 z [plánu](HISTORIE-plan.md) sestavila data osy pro klienta z výstupu [etapy H0](HISTORIE-H0.md). Stránka zatím nevznikla, žádný soubor aplikace (`public/*.js`, `server/`, `sw.js`) se neměnil.

## Výstup

`public/assets/history.json.gz` má 205 kB JSON a 40,7 kB po kompresi, limit plánu je 60 kB. Verze se odvozuje od obsahu: stejné vstupy dávají stejné bajty.

| Obsah | Počet |
|---|---|
| Uzly edic | 207 (206 vydaných + ohlášená Flowing Fists), 13 ér, 4 vydavatelé |
| Edice s logem z `public/assets/sets/` | 204. Bez loga jsou `wp` a `sp` (kód edice) a Flowing Fists. |
| Edice s japonskými originály | 130 |
| Edice s počty balení podle typu | 151, ze všech tří katalogů produktů, včetně nového `catalog-products.json.gz` (2 334 balení) |
| Milníky | 95, každý s datem, texty cs/en, zdroji a vazbou na linie |
| Ukázkové karty | 224 karet u 39 milníků, všechny s lokálním obrázkem |
| Linie a vazby | 13 linií, 6 vazeb dotisků a výročí |
| Součty | 19 188 tištěných čísel, 21 499 karet včetně secret |

Typy vydání:

| Typ | Počet |
|---|---|
| Hlavní | 107 |
| Speciální | 24 |
| Podedice | 11 |
| Promo | 12 |
| Trenérské sady | 20 |
| McDonald's | 12 |
| POP | 9 |
| Ostatní | 5 |
| Balíčky | 3 |
| Energie | 3 |
| Ohlášené | 1 |

Seznam balení u edice se do souboru nekopíruje, zůstává v Produktech. Historie nese jen počty podle typu.

## Nové a upravené skripty

| Soubor | Co dělá |
|---|---|
| `scripts/history-model.mjs` | Sdílený model: edice s vyřešeným datem, typem, érou, logem a vazbou na katalog |
| `scripts/build-history.mjs` | Spustí kontrolu, při chybě nic nezapíše, jinak zapíše `public/assets/history.json.gz` a `data/history-catalog-dates.json` |
| `scripts/check-history.mjs` | Kontrola přepsaná nad model, exportuje `validate()` pro sestavení a testy |
| `scripts/history-dates.mjs` | Navíc zapisuje `data/history/dates.json` s daty ze všech zdrojů |
| `tests/history.test.mjs` | 7 testů, viz níže |

Sestavení i testy čtou jen soubory, které jdou do vydání. Soukromé kopie Bulbapedie, pokemon-tcg-data a Press v `runtime/` potřebuje jen nové stažení zdrojů. `build-release.mjs` adresář `runtime/` nebalí.

Postup po změně kurátorských dat nebo katalogu:

```sh
node scripts/build-history.mjs
npm test
```

## Testy

`npm test` prošel: 57 z 57 testů, z toho 7 nových. Testy kontrolují:

- kurátorská data projdou kontrolou bez chyb;
- sestavení je deterministické a přibalený soubor odpovídá vstupům (počty, ID edic a milníků);
- velikost nepřekročí 60 kB;
- každá katalogová edice je na ose, nebo výslovně mimo ni (`miscp`);
- edice mají datum, zdroj, éru a seřazení, loga existují;
- milníky mají texty cs/en, datum a zdroje, ukázkové karty existují v katalogu i jako obrázek;
- linie odkazují na známé uzly v časovém pořadí;
- opravy dat pro katalog jmenují katalogové edice s jiným, doloženým datem.

Když se změní katalog nebo kurátorská data, test „shipped file matches the inputs“ upozorní, že je potřeba znovu spustit `build-history.mjs`.

## Otevřené body (stav po H5)

1. **Data v katalogu: vyřešeno.** `data/release-dates.json` (21 edic) uplatňuje `build-catalog.cjs` i `seed.mjs`. Rozdíl zůstává jen u sporných edic a edic s přesností na měsíc.
2. **Evidence původu log je úplná.** Původ všech 205 log eviduje `data/set-logos.json` (136) nebo `data/set-art-sources.json` (69). Dřívější tvrzení o chybějící evidenci bylo omylem.
3. **Service workery:** `history.js` a data jsou v obou, viz [výsledek H2–H5](HISTORIE-plan.md#9-výsledek-h2h5).
