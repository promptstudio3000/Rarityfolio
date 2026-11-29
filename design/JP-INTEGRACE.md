# Japonské karty v hlavním katalogu (25. 11. 2026)

Zadání: japonské karty do hlavního katalogu za stávajícím přepínačem v zařízení, včetně skeneru, a co nejvíc obrázků. Tři fáze, každá ověřená. Zálohy změněných souborů: `design/archiv/jp-integrace-2026-11-25/`.

## Fáze 1 – obrázky (nasazeno: vydání `20261125-1912-665a1e69`)

TCGdex v JSON karty často uvádí `image: null`, i když soubor na `assets.tcgdex.net/ja/<série>/<edice>/<číslo>/{low,high}.webp` existuje.

- `scripts/build-jp-catalog.mjs` nově ověřuje adresu obrázku dotazem HEAD (cache `<cache>/asset-probe.json`, 6 dotazů souběžně, opakování s odstupem). `--reprobe` přeověří jen karty stávajícího `data/jp-catalog.json.gz` bez dotazů na API, `--no-probe` ověřování vypne. Řádek karty má 11. pole `probed` (1 = obrázek nalezen ověřením); starší kód ho ignoruje.
- Výsledek: **3 882 → 7 452 karet s obrázkem z 13 156 (29,5 % → 56,6 %)**. 9 296 dotazů HEAD, 3 570 nalezených. Namátkou staženo 6 obrázků: všechny skutečné WebP 16–23 kB.

| Série | Karet | Obrázek před | Po | Bez obrázku |
|---|---:|---:|---:|---:|
| PMCG (1996–) | 457 | 0 | 0 | 457 |
| neo | 323 | 0 | 0 | 323 |
| VS | 143 | 0 | 0 | 143 |
| web | 47 | 0 | 0 | 47 |
| e | 492 | 0 | 0 | 492 |
| PCG | 722 | 0 | 0 | 722 |
| BW | 58 | 0 | 0 | 58 |
| XY | 61 | 0 | 0 | 61 |
| SM (Sun & Moon) | 3 139 | 0 | 2 399 (76 %) | 740 |
| S (Sword & Shield) | 1 887 | 1 007 | 1 799 (95 %) | 88 |
| SV (Scarlet & Violet) | 3 678 | 2 875 | 3 042 (83 %) | 636 |
| M (Mega) | 2 149 | 0 | 212 (10 %) | 1 937 |
| **Celkem** | **13 156** | **3 882** | **7 452** | **5 704** |

Zbylých 5 704 karet by šlo doplnit jen z pokemon-card.com nebo fanouškovských archivů (Bulbapedia apod.). To jsem **nedělal**: jde o autorská práva a podmínky webů, o kterých nebylo rozhodnuto.

### Mezery v seznamech karet (TCGdex JA, nic jsem nedomýšlel)

83 edic nemá v TCGdex ani jednu kartu, dohromady asi 6 075 oficiálních karet:

- **ADV** 5 edic, **L (LEGEND)** 5, **XYb (XY BREAK)** 10: všechny prázdné.
- **BW**: 17 edic, karty jen u BW8a (58). **XY**: 11 edic, karty jen u CP1 a CP2 (61).
- **S**: 30 ze 45 edic prázdných (S1H, S1W, S1a, S2, S2a, S3, S3a, S4, S4a, S5a, S6a, S7R, S8a, S10D, S10b a 15 sad CS* – podle kódů nejspíš čínská vydání, která TCGdex vede pod japonštinou).
- **SM**: SM0, SM1+, sm2+, SM3+, SM4+, SM5+, SMP2. **PCG**: PCG10.

Fáze 1 do nich nic nepřidává; po doplnění v TCGdex je přinese nové spuštění skriptu.

### Druhé kolo (25. 11. 2026 večer, po rozhodnutí uživatele „práva neřešme“)

Uživatel (přes session skeneru) povolil i další zdroje. Výsledek po zdrojích:

1. **TCGdex, alternativní cesty** (malá písmena, čísla bez nul, jiné názvy série): nic navíc, chybějící karty (M, SV11B/W, SV-P, SM10a, SM1p…SM5p, tajné rarity SM nad seznamem) na asset hostu opravdu nejsou. API ani po 3 dnech prázdné edice nedoplnilo.
2. **TCGdex, edice s prázdným seznamem karet**: skript nově zkouší čísla 001…oficiální počet a dál, dokud 8 čísel po sobě chybí. **Obrázky pro 1 615 karet v 18 edicích**, které v katalogu nejsou vůbec: S1H 68, S1W 68, S1a 78, S2 106, S2a 78, S3 110, S3a 85, S4 111, **S4a 326**, S5a 84, S6a 87, S7R 79, S8a 26, S10D 88, S10b 93, SM0 4, SMP2 25, CP6 99. Uloženo v `data/jp-catalog.json.gz` jako `imageOnly` (edice → čísla). **Nejsou z nich karty katalogu**, protože TCGdex k nim nemá jména (ani raritu); BW, XY, ADV, L, XYb (kromě CP6) a CS* obrázky nemají.
3. **VPS** (jen čtení): `public/assets/card-fronts` (273 složek, 2,3 GB), `cards` (44), `origins`, `/var/lib/pokelandia/media` a ostatní aplikace – **žádné japonské obrázky**. Složka `…jp-raging-bolt` je anglický balíček z MS 2025.
4. **pokemon-card.com**: zkušební dotaz na jejich vyhledávací API mi zablokoval klasifikátor oprávnění Claude Code („Unauthorized Access“), proto jsem ho neobcházel. Chce to výslovné povolení uživatele (pravidlo pro Bash/WebFetch na `www.pokemon-card.com`). Plán: hledat podle japonského jména karty, složka obrázku nese kód edice (`/card_images/large/SV2a/…`), u nejednoznačných karet číslo z detailu karty; to by doplnilo jména k 1 615 obrázkům výše i obrázky k části z 5 704 karet.

Pokrytí obrázky u karet katalogu se v druhém kole nezměnilo (7 452 / 13 156); navíc je 1 615 obrázků karet, které katalog zatím nemá.

### Identifikace 1 615 karet podle obrázku (25. 11. 2026 noc, na pokyn uživatele)

`research/scan-ml/jp_identify.py` otiskne každý obrázek matcherem skeneru a hledá zvlášť mezi pojmenovanými japonskými kartami jiných edic a mezi anglickými kartami (japonský text dělá japonské karty navzájem podobnými víc než stejná ilustrace, proto odděleně). Přijato jen:
- **JP dotisk**: podobnost ≥ 0,90 a náskok ≥ 0,04 před nejbližším jiným jménem → japonské jméno, Pokédex, ilustrátor;
- **EN karta**: podobnost ≥ 0,85 a náskok ≥ 0,05, nebo **logika edic** – ≥ 0,45 a náskok ≥ 0,03 uvnitř anglické edice, kam míří aspoň třetina nejlepších shod celé japonské edice (S1H/S1W → swsh1, S1a/S2 → swsh2, S2a/S3 → swsh3, S3a/S4 → swsh4, S4a → swsh4.5sv, S5a → swsh6, S6a/S7R → swsh7, S10D → swsh10, S10b → swsh10.5 Pokémon GO, CP6 → xy12 Evolutions, SMP2 → det1). Jméno: japonské jméno druhu (i s ex/EX/GX/V/VMAX/VSTAR, „M … EX“, „Mega …“), jinak anglické jméno karty (trenéři, energie). Ilustrátor jen u jisté shody.
- Ostatní zůstávají **bez jména** („S4a 068“) – nic se nehádá.

Ověřeno stejnou metodou na pojmenovaných edicích (jména skrytá): **SV2a** 170 pojmenováno, 156 přesně stejné jméno, 12 správná karta s anglickým jménem trenéra, **2 špatně** (1,2 %); **S12a** 60 → 58 přesně + 2 jen jiný zápis; **S8b** 74 → 72 + 2 anglická jména.

| Edice | Identifikováno | Nejisté | Bez shody |
|---|---:|---:|---:|
| S1H / S1W | 54 / 51 | 8 / 10 | 6 / 7 |
| S1a / S2 / S2a | 57 / 80 / 53 | 17 / 20 / 19 | 4 / 6 / 6 |
| S3 / S3a / S4 | 73 / 60 / 86 | 18 / 17 / 18 | 19 / 8 / 7 |
| S4a | 125 | 139 | 62 |
| S5a / S6a / S7R | 47 / 39 / 35 | 26 / 24 / 34 | 11 / 23 / 9 |
| S8a / S10D / S10b | 2 / 56 / 64 | 13 / 20 / 12 | 11 / 12 / 17 |
| CP6 / SM0 / SMP2 | 75 / 0 / 14 | 9 / 3 / 9 | 15 / 1 / 2 |
| **Celkem** | **971** | **416** | **226** |

(2 karty mají jen malý obrázek, nejsou v tabulce.) Zdroj jmen: 141 JP dotisk, 689 japonské jméno druhu, 141 anglické jméno. Výsledek je v `data/jp-identified.json`; `build-jp-catalog.mjs` z něj a z `imageOnly` udělá **1 615 nových karet katalogu** (12. pole řádku `extra: {from: 'picture', name: 'ja'|'species'|'en'|null, match}`).

**Pokrytí po všech zdrojích**: 14 771 karet, **9 067 s obrázkem (61 %)**; série: SM 2 428/3 168, S 3 286/3 374, SV 3 042/3 678, M 212/2 149, XYb 99/99, starší ére 0. Index skeneru: 22 925 EN + **9 061 JP**; volba jazyka na 100 + 100 kartách: JP 100/100, EN 99/100 (1 nejistý), 0 chyb, 0 EN karet s JP tiskem.

### Třetí kolo: pokemon-card.com (26. 11. 2026, uživatel povolil přímo: „Ano, obojí“)

- `scripts/fetch-pcc-cards.mjs`: seznam celé oficiální databáze (`list`, 607 stránek, **23 033 karet**: jméno + cesta obrázku se složkou edice), detail karty (`details`/`marks`: kód edice, číslo, ilustrátor; 5 789 detailů). 1–2 dotazy za sekundu, cache v `runtime/pcc-cache/` (mimo vydání).
- Složky = ID edic TCGdex u novějších edic; starší mají jiné kódy → `data/pcc-set-map.json` (28 edic LEGEND/BW/XY/XY BREAK, spárováno podle jména a počtu karet). Databáze začíná érou DP/LEGEND: **PMCG, neo, VS, web, e, PCG (2 184 karet) tam nejsou**; DP/DPt edice tam jsou, ale TCGdex je mezi japonskými sériemi vůbec nemá (nepřidával jsem nové edice).
- `build-jp-catalog.mjs` (krok pokemon-card.com): párování podle tištěného čísla, jinak podle jména jen když je jedinečné na obou stranách. Výsledek: **+2 944 obrázků** ke kartám z TCGdex, **oficiální jména pro 1 614 z 1 615 karet „z obrázku“**, **+2 312 karet** edic, které TCGdex vede prázdné (LEGEND 322, BW 800, XY 589, XY BREAK 601). Obrázky se načítají přímo z pokemon-card.com (`…/card_images/large/<složka>/<soubor>.jpg`, ~200 kB, jen velká verze).
- Kontrola mé identifikace podle obrázku proti oficiálním jménům: **822 z 830 přesně**, 7 jen jiný zápis (MフシギバナEX × メガフシギバナEX), **1 špatně** (S4a-248).

**Pokrytí po všech zdrojích (živě od vydání `20261126-0052-630dedf9`):**

| Série | Karet | S obrázkem | Zdroj obrázků navíc |
|---|---:|---:|---|
| PMCG / neo / VS / web / e / PCG | 2 184 | 0 | nikde (TCGdex ani pokemon-card.com) |
| L (LEGEND) | 322 | 322 | pokemon-card.com (celé edice nové) |
| BW | 858 | 851 | pokemon-card.com |
| XY | 650 | 650 | pokemon-card.com |
| XY BREAK | 700 | 700 | TCGdex (CP6) + pokemon-card.com |
| SM | 3 168 | 2 885 | +457 pokemon-card.com |
| S | 3 374 | 3 291 | TCGdex + obrázky prázdných edic |
| SV | 3 678 | 3 550 | +508 pokemon-card.com |
| M (Mega) | 2 149 | 2 074 | +1 862 pokemon-card.com |
| **Celkem** | **17 083** | **14 323 (84 %)** | |

Vývoj: 3 882 (TCGdex API) → 7 452 (asset host) → 9 067 (prázdné edice) → **14 323** (pokemon-card.com). VPS žádné japonské obrázky neměl.

**Skener**: index 22 925 EN + **14 317 JP** (`catalog-cc-ja.npz` 35 MB). Volba jazyka na 100 + 100 kartách: 100/100 a 100/100, 0 chyb, 0 EN karet s JP tiskem. JP správně na 1. místě 89/100; všech 11 zbylých je dotisk téže karty (stejné jméno, rozdíl podobnosti < 0,004), rozhodne číslo nebo uživatel.

**Navazující**: obrázky z pokemon-card.com jsou velké (~200 kB) a načítají se z cizího webu – vyplatí se je zmenšit a hostovat u nás (jako `card-fronts`); edice DP/DPt by šly přidat z pokemon-card.com jako nové sady.

## Fáze 2 – jeden katalog za přepínačem (nasazeno: `20261125-2231-aa262ec5`)

### Datový model

- Japonské edice, karty a tisky jsou v hlavních tabulkách s předponou **`ja-`**: edice `ja-SV2a`, karta `ja-SV2a-006`, tisk `ja-SV2a-006:Holo:` s `printings.lang='ja'`. Žádné anglické ID z TCGdex předponou `ja-` nezačíná (ověřeno na `catalog.json.gz` i `collector.json.gz`).
- Série dostanou čitelné jméno s příponou „· JP“ (`Scarlet & Violet · JP`), aby se nemíchaly s anglickými.
- Ceny: Cardmarket trend z TCGdex (EUR) jako řádky `prices` u každého tisku karty.
- **Migrace v20** (jen nové tabulky, podle pravidel `migrations.mjs`): `set_langs` (jazyk edice), `jp_printings` (tisk → karta a varianta TCGdex, jak je znala `jp_holdings`), `jp_merged` (co už bylo přeneseno z `jp_holdings`).
- Načítání: `server/jp-catalogue.mjs` `loadJpCatalogue()` jako další položka `seed()` (`jp-catalog`, verze dat + `JP_LOADER`), tedy stejně jako ostatní referenční data, ne migrací.

### Sbírka a vratnost

- `mergeJpHoldings()` při každém startu přenese `jp_holdings` do `holdings` (do prvního alba uživatele). `jp_merged` si pamatuje přenesené množství, takže se přenáší jen rozdíl: kdyby starší vydání po návratu `jp_holdings` změnilo, nové vydání to dorovná. Karty, které v katalogu chybí, zůstanou v `jp_holdings` a zkusí se znovu.
- `jp_holdings` se nemaže ani nemění: starší vydání po návratu vidí japonskou sbírku tak, jak byla před přechodem.
- **Návrat na vydání se schématem 19**: `node scripts/jp-unmerge.mjs` (na serveru v `current`, s `POKELANDIA_DB`) zapíše aktuální japonské kusy zpět do `jp_holdings` (součet přes alba, max. 999 jako dřív) a odstraní japonský katalog i vše, co na něj odkazuje (holdings, ceny, wishlist…). Pak je možné aktivovat starší vydání. `--keep-catalogue` jen zapíše sbírku zpět.
- Zápisy přes staré endpointy (`v2/jp-holding`) i import sbírek (Collectr apod.) jdou nově do `holdings`.

### Přepínač

- Zůstává v zařízení (`localStorage['poke-jp']`). Klient (`public/ui.js` `api()`) při zapnutí posílá hlavičku **`X-Pokelandia-Jp: 1`**; server pustí požadavek v `withLanguages()` (AsyncLocalStorage v `server/db.mjs`) a SQL funkce **`lang_hidden(id)`** vrací 1 pro `ja-…`, pokud nejsou zapnuté. Mimo požadavek (úlohy na pozadí, testy) platí „vypnuto“.
- **Vypnuto**: `sets` je vynechá (Edice si je vyžádají `?ja=1` a ukážou je ve sbalené sekci „Japonské edice“ na konci, mimo všechny počty); hledání v katalogu vrací japonské karty zvlášť (`ja`, první strana, max. 24) a ukazují se ve vlastní skupině za anglickými; nepočítají se do Chybí mi, kompletace edic, přehledu, hodnoty (`v2/value`, `valueNow`, top karty), statistik profilu ani filtrů. Japonskou edici jde otevřít i tak.
- **Zapnuto**: katalog, sbírka, Chybí mi, hodnota, přehled, detail karty (štítek JA, obrázek z TCGdex), hledání, quick-add.
- Stará záložka `#v2-jp` při zapnutí přesměruje na `#sets?lang=ja` (Edice jen japonské), `#v2-jp-set?id=X` na `#cards?set=ja-X`. Vícejazyčné hledání (`#v2-search`) ukazuje japonské karty vždy ve vlastní skupině; vypnuté s poznámkou a tlačítkem.
- Denní snímky hodnoty portfolia (běží bez požadavku) japonské karty nezapočítávají; při zapnutí tak aktuální hodnota může být vyšší než poslední bod grafu.

### Co jsem neupravoval (navazující práce)

- Market (hub, nabídky obchodů, Cardmarket párování) japonské tisky neřeší: nemají ID produktů ani nabídky obchodů.
- Pokédex a stránka druhu: japonské karty dál přes `v2/jp-species` (soubor), ne přes `card-traits`.
- Obchody/wishlist s japonskými tisky fungují technicky (jsou to běžné tisky), ale nebyly zvlášť testované.

## Fáze 3 – skener (nasazeno 26. 11. 2026, služba `pokelandia-scan` restartována)

### Jak to funguje

- **Index**: `research/scan-ml/jp_fronts.py` stáhne `high.webp` (600×825) každé japonské karty s obrázkem, zmenší na velikost matcheru 384×536 a uloží do `runtime/scan-ml/jp-fronts/<edice>/<id>.webp` (mimo vydání). `research/scan-ml/cc_index_jp.py` vezme anglický `catalog-cc.npz`, otiskne japonské obrázky ONNX matcherem služby a připíše řádky `ja-<id>`.
- **Jazykový model**: `models/language-classifier.onnx` z HF `cardcorpus/pokemon-card-scanner` (Apache-2.0, 7,4 MB, SHA-256 `9c901261…` ověřen proti `SHA256SUMS`). LCNet-050 nad pruhem se jménem, patou a textem pravidel narovnané karty, 12 jazyků; předzpracování podle jejich `language.py` (`deploy/scan-service/cc_onnx.py` `LanguageModel`).
- **Služba**: každý POST může nést `X-Langs: en` (výchozí) nebo `en,ja`. Bez japonštiny se `ja-` řádky indexu z hledání vyřadí. S japonštinou rozhodne jazykový model: drží-li jazyk ≥ 0,95 podílu mezi EN a JA, hledá se jen v jeho tiscích; jinak v obou (dvojčata pak rozhodne číslo nebo uživatel). Výsledek nese `language: {language, share, guess, confidence}`. `/health` hlásí i `japanese` a `languageModel`.
- **Rozhodování** (`cc_decide.py` `Catalog`): japonské karty z `data/jp-catalog.json.gz` vydání, tištěné číslo se stejně širokým jmenovatelem (`006/165`, `001/078`) pro čtečku čísla.
- **Node**: `server/scan-match.mjs` posílá `X-Langs` podle přepínače (`jpShown()`); textová (OCR) cesta `server/scan.mjs` zůstává jen anglická (japonské `ja-` karty v ní jen dohledá podle ID).

### Měření (25. 11. 2026, lokálně, CPU)

- Index: 22 925 EN + **7 448 JP** = 30 373 otisků (28,7 MB, `runtime/scan-ml/cardcorpus/catalog-cc-ja.npz`). Obrázky: 7 448 z 7 452 (4× 404 na TCGdex). Stažení 12 min, otisky 6,5 min.
- `research/scan-ml/jp_lang_eval.py`, 150 JP + 150 EN karet, z obrázků katalogu udělané „fotky“ (menší, rozmazané, JPEG 70, jas, natočení ±2°), rychlá cesta živého náhledu (`embed_crops`):

| | JP vypnuté (`en`) | JP zapnuté (`en,ja`) |
|---|---|---|
| JP karty: správná karta na 1. místě | 0/150 (vždy jen EN, viz níže) | **145/150** |
| JP karty: jazykový model | – | **150/150 ja**, 0 chyb |
| EN karty: správná karta na 1. místě | 145/150 | **145/150** |
| EN karty: jazykový model | – | 149/150 en, 1 nejistý, 0 chyb |
| EN karty dostaly JP tisk | 0 | **0** |

  Všech 5 + 5 chyb na 1. místě jsou dotisky se stejnou ilustrací (rozdíl podobnosti < 0,005); služba je dává jako dvojčata a rozhodne číslo karty nebo uživatel – stejně jako dosud u anglických.
- JP karta při **vypnuté** JP: nejbližší anglická karta má podobnost jen 0,38–0,66, pod prahem 0,70 → „žádná karta“, žádná chybná anglická shoda.
- End-to-end přes službu (`POST /match`, rozmazaná fotka リザードンex SV2a 006): `en` → `none`; `en,ja` → `auto ja-SV2a-006`, jazyk ja 0,995, číslo přečteno „006/165“ a potvrzeno (`read_ok: true`). Anglická karta (sv03.5-006) s `en,ja` → `auto sv03.5-006`, jazyk en 0,996.
- Režie jazykového modelu: ~20–40 ms na kartu (0,37–0,39 s → 0,41 s celé `/match`); běží jen při zapnuté JP.
- Pozor: nejde o skutečné fotky japonských karet (žádné nemáme). Ověřit na telefonu s pár skutečnými JP kartami po nasazení.

## Nasazení fází 2 a 3

Uživatel nasazení schválil (přes session skeneru, 25. 11. 2026). **Archiv je hotový: `runtime/releases/pokelandia-20261125-2231-aa262ec5.tar.gz`** (živé 1912 + soubory níže + data s 1 615 kartami, `pokelandia-shell-51`; 258/258 testů v stagingu). Spuštění `push-release.sh` ale zablokoval klasifikátor oprávnění Claude Code (souhlas přeposlaný z jiné session mu nestačí), proto **zatím neběží**. Stačí uživatelův souhlas přímo v této session, nebo spustit sám:

```
deploy/push-release.sh root@72.61.188.39 runtime/releases/pokelandia-20261125-2231-aa262ec5.tar.gz
```

Bez `--with-fronts`: japonské obrázky se načítají z TCGdex, `card-images.json.gz` se nemění. Na VPS je 12 GB volných (95 %).

Postup (pro další vydání):

Obsahuje migraci 20 a změnu skenovací služby, proto ne bez souhlasu. Postup:

1. Staging = rsync živého vydání (bez `public/assets/card-fronts`) + soubory: `server/{db,jp-catalogue,migrations,seed,main,catalog,portfolio,scan,scan-match}.mjs`, `server/v2/{profile,value,jp,imports}.mjs`, `public/{ui,views,v2,v2-jp,features}.js`, `public/sw.js` s dalším číslem cache, `scripts/jp-unmerge.mjs`, `deploy/scan-service/{cc_onnx,cc_decide,server}.py`. Všechny tyto soubory byly před úpravou shodné s živým `20261125-1835`/`1912`; těsně před sestavením znovu porovnat (jiné session).
2. `node scripts/build-release.mjs --skip-tests --root <staging>`, `deploy/push-release.sh root@72.61.188.39 <archiv>`. První start načte 13 156 japonských karet (~1–2 s) a přenese `jp_holdings`.
3. Modely služby (index nyní `catalog-cc-ja.npz` 30,3 MB, MD5 8c3aa15e…): `runtime/scan-ml/cardcorpus/models/language-classifier.onnx` → `/opt/ps3000/apps/pokelandia-scan/models/models/`, `runtime/scan-ml/cardcorpus/catalog-cc-ja.npz` → `/opt/ps3000/apps/pokelandia-scan/models/catalog-cc.npz` (starý zálohovat; služba je dál zpětně kompatibilní, bez hlavičky `X-Langs` hledá jen anglicky), `systemctl restart pokelandia-scan`, zkontrolovat `curl 127.0.0.1:4389/health`.
4. Nové SQL ověřeno na serverovém Node 24.14.1 / SQLite 3.51 (kopie v /tmp, 61/61 testů, smazáno).
