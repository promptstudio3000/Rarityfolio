# Více sbírek v jedné aplikaci: přepínání logem, mince, známky, vlastní

Stav k 29. 11. 2026. Je to zatím jen návrh, v kódu z něj nic není. Navazuje na současnou navigaci (`public/app.js` `navSections()`), tokeny (`public/tokens.css`), evidenci kusů (`server/v2/copies.mjs`) a skener (`server/scan*.mjs`, `public/scan-flow.js`, `public/live-scan.js`).

## Shrnutí

- **Sbírka je nejvyšší vrstva aplikace.** Pokémon TCG je jedna sbírka, další jsou Mince, Známky a libovolný počet vlastních sbírek. Přepíná se kliknutím na logo, na počítači přes rozbalovací nabídku a na telefonu přes spodní panel.
- **Rozvržení zůstává stejné.** Sekce, jejich pořadí, horní záložky, spodní lišta, karta detailu i výsledek skeneru vypadají všude stejně. Mění se značka, barevná paleta, tvar dlaždice a slovník (karta / mince / známka / předmět). Sekce, kterou sbírka nepotřebuje, v menu chybí. Jiné uspořádání ale nevzniká.
- **Pokémon část zůstává beze změny.** Nové sbírky mají vlastní tabulky. Současné `holdings`, `copies` a katalog se neupravují, takže existující sbírka nemůže utrpět a starší release dál čte stejná data.
- **Každý předmět má jeden společný formulář.** Obsahuje název, fotky, počet, rok nebo období, zemi, stav, nominál, odhad hodnoty, pořízení, umístění a poznámku. Šablona konkrétní sbírky k tomu přidá vlastní pole. Uživatelovo „hodnota“ dělím na **nominál** a **odhad hodnoty**, protože u mincí a známek znamenají něco jiného.
- **Skener má pro každou sbírku vlastní profil.** Rámeček je kruhový u mincí, obdélníkový u známek a volný u vlastních předmětů. Mince se fotí z obou stran. AI z fotky jen předvyplní formulář. U Pokémona dál rozhoduje číslo karty a model. U ostatních sbírek se nic neuloží bez potvrzení a pole navržená AI zůstanou označená, dokud je člověk nepotvrdí.
- **Data se sbírají ve třech úrovních:**
  - nejdřív vlastní evidence bez katalogu, ta funguje od prvního dne;
  - potom AI návrh z fotky;
  - nakonec katalogy tam, kde to dovolí licence: Numista pro mince, vlastní číselník ČSR–ČR–SR a později případně Colnect pro známky.
- **Postup:**
  - F1: přepínač a vlastní sbírka;
  - F2: šablony mincí a známek, AI předvyplnění;
  - F3: hromadné focení (mince na stole, stránka alba se známkami);
  - F4: katalogy a „Chybí mi“;
  - F5: market a veřejná vitrína.
- **Další karetní hry** (Magic, Yu-Gi-Oh!, One Piece…) jsou katalogové sbírky vedle Pokémona a využívají jeho kód. Ceny pro všechny dá Cardmarket ve stejném formátu jako dnes. Postup H0–H3 je v kapitole 12.

## Co beru z návrhu Codexu a co odkládám

| Beru | Proč |
|---|---|
| Šablona určuje pole, kus je můj exemplář. | To je jádro návrhu. Nová sbírka nepotřebuje nový kód, jen šablonu. |
| Předmět lze přidat bez katalogu, ve stavu „Zatím neurčeno“. | U známek a vlastních sbírek bude takových předmětů většina. |
| Pořizovací cena, odhad a nabídková cena se nesmí míchat. | Předmět bez odhadu se do hodnoty nepočítá jako nula. Přehled ukáže, kolik předmětů oceněno není. |
| U každého údaje je vidět, kdo ho navrhl a jestli je potvrzený. | Pole navržená AI mají značku, dokud je člověk nepotvrdí. |
| Kompletace se počítá jen vůči jasně vymezenému seznamu. | „Chybí mi“ existuje jen tam, kde je seznam: katalogový nebo vlastní. |
| Soukromí platí od začátku. | Předměty, fotky, ceny i umístění jsou soukromé. Zveřejňuje se jen to, co člověk sám vystaví. |

| Odkládám | Proč |
|---|---|
| Komunitní témata (vrstvy napříč druhy, veřejná, s vlastními správci). | Potřebují moderaci, společný katalog a hodně uživatelů. Teď stačí vlastní sbírky jednoho člověka. Datový model jim nebrání. |
| Společný katalog spravovaný komunitou a slučování duplicit. | Stejný důvod. Až bude víc lidí sbírat stejné mince, nabídne se „navrhnout do katalogu“. |
| Tržiště pro mince a známky. | Až ve F5, a nejdřív jen jako „Hledám“ a vitrína. |
| Další karetní hry neodkládám, mají vlastní kapitolu 12. | Nejsou to vlastní sbírky. Jsou to další katalogy vedle Pokémona a využijí jeho kód. |

## 1. Pojmy

| Pojem v UI | Uvnitř | Příklad |
|---|---|---|
| **Sbírka** | `space` · druh (`pokemon`, `coins`, `stamps`, `custom`) + název, paleta a značka | „Mince“, „Známky po dědovi“, „Odznaky“ |
| **Šablona** | definice polí druhu + vlastní pole sbírky | Mince: země, nominál, rok ražby, mincovna, materiál… |
| **Předmět** | `item` · jeden záznam s počtem kusů | „10 Kčs 1968, 50. výročí ČSR“, 2 ks |
| **Album** | `space_album` · organizace uvnitř sbírky | „Pamětní stříbrné“, „Zásobník A4 č. 3“ |
| **Umístění** | text u předmětu | „str. 4, řada 2“ nebo „krabice B“ |
| **Katalogový odkaz** | `catalog_ref` · volitelné spojení se zdrojem | `numista:12345`, `pofis:1234` |

Jedna sbírka = jeden druh. Uživatel může mít víc sbírek stejného druhu, například „Mince ČSR“ a „Mince světa“, ale výchozí doporučení je jedna sbírka a v ní alba. Duplicity řeší počet kusů. Kus, který má vlastní fotky nebo jiný stav, se oddělí tlačítkem „Rozdělit“.

## 2. Přepínač v logu

**Kde:**

- **Počítač, plný panel:** v hlavičce panelu je místo „Pokelandia“ značka sbírky, její název a malá šipka ▾. Klik otevře nabídku pod logem.
- **Sbalený panel (rail):** jen značka. Klik otevře stejnou nabídku vpravo od ní.
- **Telefon:** klepnutí na značku v horní liště otevře spodní panel s velkými dlaždicemi ve dvou sloupcích. Každá dlaždice má barvu své sbírky.

**Obsah nabídky:**

1. Seznam sbírek ve vlastním pořadí. U každé je značka, název a jeden řádek čísel („128 mincí · 12 400 Kč“). Aktivní sbírka má fajfku.
2. Oddělovač, pak „+ Nová sbírka“.
3. „Upravit sbírky“: přejmenovat, změnit barvu a značku, seřadit, skrýt (data zůstanou) nebo smazat. Před smazáním se nabídne export a smazání se potvrzuje.

**Ovládání:**

- Šipky, Enter a Esc.
- Fokus se po zavření vrací na logo.
- Bez tooltipů při najetí myší (viz `pokelandia-nav-sections`).
- Na počítači `Ctrl/⌘ + 1…9` přepne na n-tou sbírku.

**Nová sbírka na tři klepnutí:**

1. Druh: Mince · Známky · Vlastní. U vlastní se nabídnou předvolby jako Odznaky, Pohlednice, Figurky, Pivní tácky nebo Prázdná.
2. Název, barva a značka. Vše je předvyplněné a jde rovnou potvrdit.
3. Hotovo. Otevře se prázdný Přehled s jedním hlavním tlačítkem „Vyfoť první minci“ a vedlejším „Přidat ručně“.

**Co se při přepnutí změní:**

- `document.documentElement.dataset.palette` přepne barevné tokeny.
- Značka v panelu i v horní liště a favicon (`link[rel=icon]`). Ikona PWA zůstává jedna.
- Navigace podle schopností sbírky (kapitola 4).
- Placeholder hledání („Hledat minci, zemi nebo rok“) a rozsah hledání.
- Přechod: krátké prolnutí barvy. Obsah se vymění stejným view transition jako dnes.

**Adresa:** aktivní sbírka je v URL jako parametr `sp`, třeba `#collection?sp=12`, `#scanner?sp=12` nebo `#item?sp=12&id=55`. Názvy tras zůstávají stejné, takže `sectionOf()`, `activeKey()` a záložky fungují beze změny. Bez `sp` se otevře Pokémon, takže všechny dnešní odkazy, záložky a sdílené adresy fungují dál. `anchor()` přidá `sp` sám, když je aktivní jiná sbírka než Pokémon. Poslední sbírka se pamatuje v `localStorage` (`poke-space`) a s ní se otevře holé `#dashboard`. Zpět a vpřed v prohlížeči přepínají i sbírku, protože je součástí adresy.

## 3. Stejné rozvržení, jiná identita

| Sbírka | Značka (rodina „Jiskra“, mřížka 64 × 64, stejný obrys a fólie) | Paleta | Dlaždice | Slovník |
|---|---|---|---|---|
| Pokémon | dnešní Jiskra (karta s jiskrou) | Master Ball, fialová → purpurová, jako dnes | 63 : 88, roh 7 % | karta / karty / karet |
| Mince | dvě mince v zákrytu s jiskrou | Zlato: jantarová → měděná, tmavý bronz pro text | čtverec s kruhovým výřezem fotky a kovovým prstencem | mince / mince / mincí |
| Známky | známka se zoubkovaným okrajem a jiskrou | Pošta: petrolejová → modrá | poměr podle fotky (výchozí 4 : 5), zoubkovaný okraj maskou | známka / známky / známek |
| Vlastní | krabička, drahokam, hvězda, odznak… (8 tvarů) | výběr z 8 ověřených palet: Smaragd, Korál, Ocel, Indigo, Rubín, Les, Písek, Noc | 1 : 1, fotka vložená celá (`contain`) na neutrálním pozadí | uživatel může zadat vlastní tvary slova (odznak / odznaky / odznaků), jinak předmět / předměty / předmětů |

**Implementace palet:**

- Barvy jsou dnes skoro všude přes proměnné: `app.css` má 115 použití `var(--accent…/--grad…/--night…)` a jen 15 natvrdo zapsaných fialových barev, `v2-grade.css` 14, `v2.css` žádnou. Natvrdo zapsané barvy se nejdřív převedou na proměnné.
- Každá paleta přepisuje stejnou sadu tokenů: `--accent`, `--accent-strong`, `--accent-soft`, `--accent-text`, `--on-accent`, `--grad`, `--grad-hover`, `--night`, `--series-1/2`. Vždy pro světlý i tmavý motiv.
- Gradient `#g-accent` v `index.html` dostane `stop-color: var(--grad-a/b/c)`, aby ikony měnily barvu s paletou.
- Paleta projde kontrolou kontrastu WCAG AA: `--accent-text` na `--surface` alespoň 4,5 : 1 a `--on-accent` na `--accent` alespoň 4,5 : 1 v obou motivech. Kontrola poběží jako test, ne jako ruční kontrola. Pozor na zlatou: žlutý text na bílé neprojde, proto má tmavý bronz pro text a gradient jen pro plochy.
- Barvy vzácnosti (`--tier-*`) a barvy grafů zůstávají společné.

**Co se nemění:** typografie, mezery, rádiusy, výšky ovládacích prvků, ikony sekcí, animace, skleněný skener.

## 4. Navigace podle schopností sbírky

`navSections()` dostane aktivní sbírku a z jejích schopností vybere sekce a záložky. Pořadí sekcí je pevné.

| Sekce | Pokémon (dnes) | Mince | Známky | Vlastní |
|---|---|---|---|---|
| Přehled | beze změny | hero: počet, odhad hodnoty, „neoceněno“, „neurčeno“; rychlé akce; nejnovější; podle zemí a období | stejně, podle zemí a emisí | stejně, podle alb a štítků |
| Sbírka | Vlastním · Chybí mi · Cíle · Hodnota · Kusy · Binder · Import | Vlastním · Hledám · Hodnota · Alba · Import a export | stejně | Předměty · Hledám · Hodnota · Alba · Import a export |
| Skener | Rozpoznat · Live · Hromada · Grading | Rozpoznat minci · Hromada (F3) | Rozpoznat známku · Stránka alba (F3) | Vyfotit předmět |
| Grading | ano | — (stav se zadává ve formuláři) | — | — |
| Market | Nabídky · Wishlist · Radar · Produkty · Balíčky · Profil | — do F5 | — do F5 | — do F5 |
| Katalog | Edice · Karty · Pokédex · … | až s katalogem (F4): Typy · Země | až s katalogem (F4) | — |
| Správa | admin | admin | admin | admin |

**Spodní lišta na telefonu** má vždy pět míst: Přehled · Sbírka · Sken · 4. místo · Menu. Na 4. místě je u Pokémona Market, u ostatních sbírek „Hledám“, dokud nemají market. Lišta tak nikdy nezmění tvar.

**„Hledám“ místo samostatného wishlistu:** předmět má stav `owned` (vlastním) nebo `wanted` (hledám). Hledaný předmět nemusí mít fotku. Jakmile ho člověk sežene, jedním klepnutím ho přepne na „vlastním“. Tentýž seznam slouží jako „chybí mi“ u sbírek bez katalogu.

**Hledání** (`/` a dialog `#search`) hledá v aktivní sbírce a nahoře ukazuje, kde hledá („Hledáš v: Mince“). Přepínač „Ve všech sbírkách“ hledá v předmětech všech sbírek, Pokémon katalog z toho zůstává venku.

## 5. Šablony a pole

### Společná pole (všechny sbírky kromě Pokémona)

| Skupina | Pole | Poznámka |
|---|---|---|
| Identita | **Název**\*, typ, rok nebo období (od–do), země / původ | název může navrhnout AI; období umožní „1918–1939“ |
| Kus | počet, stav (stupnice šablony), štítky | |
| Hodnota | **nominál** + jednotka (10 Kčs), **odhad hodnoty** + měna + zdroj + datum | nominál je fakt o předmětu; odhad je kolik to stojí |
| Pořízení (soukromé) | datum, cena + měna, odkud (obchod, aukce, výměna, dar, dědictví, jiné) | stejné hodnoty jako `copies.origin`, přibude „dědictví“ a „aukce“ |
| Umístění | album, umístění (text) | |
| Poznámka | volný text | |
| Určení | neurčeno · určeno · ověřeno (atest, certifikát) | výchozí „neurčeno“, dokud se nevyplní země a rok |

Země: seznam obsahuje i historické útvary (Rakousko-Uhersko, ČSR, Protektorát Čechy a Morava, Slovenský štát, ČSSR, ČSFR, ČR, SR…). Moderní státy mají ISO kódy, historické vlastní kódy. Podklad bude z Wikidata (CC0). Měny a jednotky (K, h, Kčs, Kč, zl…) ze stejného zdroje.

### Mince

| Identita | Kus |
|---|---|
| země, nominál + měna, rok ražby, mincovna / značka mincovny, typ (oběžná, pamětní, sada, medaile, žeton, jiné), motiv / název ražby, materiál (Au, Ag, Cu-Ni, bronz, mosaz, hliník, ocel, bimetal…), ryzost, hmotnost (g), průměr (mm), hrana (hladká, vroubkovaná, s nápisem), náklad, katalogové číslo (KM#, Numista N#, jiný) | stav: česká stupnice 0 · 0/1 · 1 · 1/2 · 2 · 2/3 · 3 · 3/4 · 4 a mezinárodní UNC · AU · XF · VF · F · VG · G a proof; uživatel si vybere, kterou chce zobrazovat; varianta nebo chyba ražby; certifikace (NGC, PCGS + číslo) |

Převod mezi českou a mezinárodní stupnicí je potřeba ověřit s numismatikem, než ho aplikace bude zobrazovat jako ekvivalent.

### Známky

| Identita | Kus |
|---|---|
| země / poštovní správa, rok vydání, nominál + měna, emise / série, motiv, barva, typ (známka, aršík, sešitek, kupon, FDC, celina, celistvost, jiné), katalogové číslo + katalog (Pofis, Michel, Scott, SG, Yvert, Colnect), zoubkování (např. 11¾), vodoznak, papír | stav: `**` svěží, `*` s nálepkou nebo její stopou, `(*)` bez lepu, `⊙` razítkovaná, na celistvosti; razítko (místo, datum); deskové vady a variety (DV); atest (zkoušeno, kým) |

### Vlastní sbírka

- Začíná společnými poli. Předvolba (Odznaky, Pohlednice…) přidá pár typických polí.
- Vlastní pole: popisek, typ (text · číslo s jednotkou · datum · výběr · ano/ne), u výběru možnosti.
- Než aplikace pole přidá, nabídne podobné existující pole, aby nevznikl „Rok“ podruhé.
- Změna popisku je bezpečná. Změna typu pole s daty se nepovoluje. Místo ní vznikne nové pole a staré se schová (`retired`), data zůstanou.
- Filtry: vlastní pole typu výběr, ano/ne nebo číslo se objeví v řádku filtrů pod „Více“.

### Formulář a značka AI

- **Rychlé přidání:** fotka + název. Zbytek je ve sbalených skupinách.
- Pole vyplněné AI má malou jiskru ✦ a nápis „návrh“. Úprava nebo potvrzení („✓ Potvrdit vše“) značku odstraní. Seznam nepotvrzených klíčů je uložený v `items.ai_fields`.
- Detail předmětu má stejnou kostru jako detail karty:
  - vlevo velká fotka, u mincí s otočením líc ↔ rub (klepnutí, krátká animace otočení);
  - vpravo skupiny polí a akce Upravit, Přesunout, Rozdělit, Duplikovat, Smazat;
  - pod tím historie změn (`journal`) s možností vrátit úpravu.

## 6. Fotky

- **Role:**
  - `front` (u mince líc);
  - `back` (rub, u známky zadní strana s lepem a vodoznakem);
  - `detail` (značka mincovny, razítko, vada);
  - `document` (atest, účtenka).

  Na předmět jich může být víc. První `front` je titulní.
- **Zpracování v prohlížeči před nahráním:**
  - zmenšení na delší stranu 2048 px (u `detail` 2560 px);
  - náhled 480 px;
  - kódování do WebP, kde ho prohlížeč umí, jinak JPEG 0,85.
- Překódování přes canvas zahodí EXIF včetně GPS. Fotka z telefonu by jinak nesla polohu domova sběratele. Test ověří, že nahraný soubor EXIF nemá.
- **Úložiště: na disku, ne v databázi.**
  - Dnešní `copy_photos` drží BLOB v SQLite. Každá záloha před releasem by s tisíci fotek rostla o stovky MB a disk VPS už byl na 96 %.
  - Soubory budou v `/var/lib/pokelandia/media/<2 znaky hashe>/<sha256>.webp` + `_t.webp`. V databázi zůstane jen hash, rozměry a velikost.
  - Zálohuje se zvlášť a přírůstkově (rsync), ne s každým releasem.
  - Fotky se servírují jen vlastníkovi přes `GET /api/items/photo?id=` s kontrolou přístupu. Veřejně až ve vitríně (F5).
- **Kvóta:**
  - na začátku 500 MB na uživatele, admin ji může zvýšit;
  - přehled zabraného místa v Profil → Nastavení;
  - odhad 300–450 kB na fotku, tedy zhruba 1 000–1 500 fotek na 500 MB.

## 7. Datový model

Migrace 21 (podle posledního známého čísla; před vydáním ověřit proti živému releasu). Pravidla z `server/migrations.mjs` platí:

- jen `CREATE … IF NOT EXISTS`;
- triggery bez `RAISE` a bez kvalifikovaných názvů tabulek (SQLite 3.51 na serveru).

```sql
CREATE TABLE IF NOT EXISTS spaces(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users,
  kind TEXT NOT NULL CHECK(kind IN ('coins','stamps','custom')),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
  palette TEXT NOT NULL,                 -- seznam palet je v kódu (gold, post, emerald…)
  mark TEXT NOT NULL,                    -- coin, stamp, box, gem…
  noun TEXT CHECK(noun IS NULL OR json_valid(noun)),  -- ["odznak","odznaky","odznaků"]
  preset TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived TEXT,
  UNIQUE(user_id,id)
);
CREATE TABLE IF NOT EXISTS space_fields(
  space_id INTEGER NOT NULL REFERENCES spaces ON DELETE CASCADE,
  key TEXT NOT NULL CHECK(key GLOB '[a-z]*'),
  label TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('text','number','date','select','bool')),
  unit TEXT,
  options TEXT CHECK(options IS NULL OR json_valid(options)),
  position INTEGER NOT NULL DEFAULT 0,
  retired TEXT,
  PRIMARY KEY(space_id,key)
);
CREATE TABLE IF NOT EXISTS space_albums(
  id INTEGER PRIMARY KEY,
  space_id INTEGER NOT NULL REFERENCES spaces ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE(space_id,name)
);
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users,
  space_id INTEGER NOT NULL REFERENCES spaces,
  album_id INTEGER REFERENCES space_albums ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'owned' CHECK(state IN ('owned','wanted')),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
  qty INTEGER NOT NULL DEFAULT 1 CHECK(qty BETWEEN 1 AND 999999),
  year_from INTEGER, year_to INTEGER,
  country TEXT,
  condition TEXT,
  face_value REAL, face_unit TEXT,
  est_amount REAL CHECK(est_amount IS NULL OR est_amount>=0),
  est_currency TEXT, est_source TEXT, est_date TEXT,
  paid_amount REAL CHECK(paid_amount IS NULL OR paid_amount>=0),
  paid_currency TEXT, acquired TEXT, origin TEXT,
  location TEXT,
  note TEXT,
  fields TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(fields)),      -- pole šablony
  ai_fields TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(ai_fields)), -- nepotvrzené návrhy AI
  ident TEXT NOT NULL DEFAULT 'unknown' CHECK(ident IN ('unknown','identified','verified')),
  catalog_ref TEXT,                                                  -- 'numista:12345'
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed TEXT,
  CHECK((est_amount IS NULL)=(est_currency IS NULL)),
  CHECK((paid_amount IS NULL)=(paid_currency IS NULL))
);
CREATE INDEX IF NOT EXISTS items_space ON items(space_id,state,removed);
CREATE TABLE IF NOT EXISTS item_photos(
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('front','back','detail','document')),
  position INTEGER NOT NULL DEFAULT 0,
  hash TEXT NOT NULL, mime TEXT NOT NULL,
  width INTEGER, height INTEGER, bytes INTEGER,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS item_tags(
  item_id INTEGER NOT NULL REFERENCES items ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY(item_id,tag)
);
CREATE TABLE IF NOT EXISTS catalog_refs(        -- cache katalogových záznamů (F4)
  source TEXT NOT NULL, external_id TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)),
  fetched TEXT NOT NULL,
  PRIMARY KEY(source,external_id)
);
```

- **Pokémon jako sbírka:** v `spaces` nemá řádek. Je to vestavěná sbírka s pevným klíčem `pokemon` a dál používá dnešní tabulky. Pořadí sbírek a případné skrytí Pokémona je v novém sloupci `users.space_order` (JSON). Přes `addUserColumn` jde o jedinou povolenou úpravu existující tabulky.
- **Proč pole šablony v JSON a ne v tabulce hodnot (EAV):**
  - osobní sbírky mají stovky až tisíce předmětů, takže `json_extract` filtry stačí;
  - záznam se načítá a ukládá vcelku;
  - export do CSV je přímočarý;
  - vyhledávání pokryje fulltext.
- **Fulltext:** `items_fts` (FTS5) přes název, poznámku, štítky a textová pole, synchronizovaný triggery. Před nasazením ověřit, že `node:sqlite` na serveru (Node 24.14, SQLite 3.51.2) má FTS5. Pokud ne, `LIKE` nad `items` na osobní objemy stačí.
- **Historie změn:** nové tabulky přibudou do `TABLES` v `server/journal.mjs`, aby fungovalo „vrátit úpravu“ jako u karet.
- **Hodnota sbírky:**
  - součet `est_amount × qty` přepočtený přes `cnb-fx.mjs` do zobrazované měny;
  - vedle toho „oceněno 34 ze 120“;
  - denní snímek do nové tabulky `space_snapshots(space_id, day, amount, currency, priced, items)`, aby šel kreslit graf jako u Pokémona.
- **API:** `server/items/` po vzoru `server/v2/`. Cesty:
  - `GET/POST /api/spaces`;
  - `GET /api/items?sp=…&q=…&filters`;
  - `POST /api/items` (vytvořit a upravit);
  - `POST /api/items/photo`;
  - `POST /api/items/scan`;
  - `GET /api/items/export?sp=…` (CSV + ZIP s fotkami).
- **Import:** do existujícího průvodce importem přibude cíl „sbírka“. Mapování sloupců na pole šablony udělá stávající AI mapování (`server/v2/import-ai.mjs`), uživatel ho potvrdí. Zdroje:
  - CSV a Google Tabulky hned;
  - exporty z Numisty a Colnectu, až ověříme jejich formát (F4).

## 8. Jak nasbírat data

**Princip:** nejdřív vlastní evidence s AI pomocí, katalogy až nad tím. Nový obor tak funguje od prvního dne, i když pro něj katalog nemáme.

| Sbírka | Zdroj | Co dává | Podmínky (stav ověření) | Kdy a jak |
|---|---|---|---|---|
| Vše | AI z fotky (Ollama Cloud, stávající klíč a limity) | návrh polí | náklady za dotaz jako u skeneru karet; jen pro přihlášené | F2 |
| Vše | Wikidata | země včetně historických, měny, jednotky | CC0 | F1/F2, offline JSON v `data/` |
| Mince | **Numista API** | katalog typů mincí, bankovek a žetonů, hledání, obrázky | Podle výsledků vyhledávání je zdarma 2 000 dotazů měsíčně. Hledání podle obrázku je placené: 100 € aktivace, minimum 100 € měsíčně, 0,03 € za dotaz. Je potřeba zobrazovat Numista N#. **Stránky s cenami, dokumentací ani podmínky se nepodařilo přímo načíst (403). Před použitím přečíst ToU včetně komerčního použití a licencí obrázků.** | F4: hledání typu k už určené minci (země + nominál + rok), výsledek v `catalog_refs`. 2 000 dotazů měsíčně je na celou aplikaci málo, proto cache a dotaz jen na vyžádání. Hledání podle obrázku ne, dokud se nevyplatí. |
| Mince | **Wikidata (volná „wikipedie“ pro data)** | 161 661 položek s vazbou na Numistu (vlastnost P10205 „Numista ID“). Pro ČR 645, pro Československo 463. Z těchto 1 108 položek má nominál 792, průměr 850, hmotnost 816 a datum 386. Materiál a obrázek nemá skoro žádná. | CC0, tedy volně i komerčně. Ověřeno dotazem na Wikidata 29. 11. 2026. | F2/F4: offline kostra katalogu ČR, ČSR a SR. Každý typ má rovnou N#, takže Numista se jen doplňuje přes `getType(N#)` a nemusí se v ní vyhledávat. Šetří to 2 000 dotazů měsíčně. |
| Mince | **vlastní číselník ČSR – ČR – SR** | oběžné a pamětní mince od roku 1918, řádově stovky typů | Základ z Wikidat. Fakta (nominál, rok, náklad, materiál) doplněná z veřejných údajů ČNB a NBS. Obrázky nepřebírat. | F4: offline nabídka při zadávání + „Chybí mi“ pro sady (všechny pamětní 200 Kč…) |
| Mince | ČNB: náklady pamětních a obchodních mincí od roku 1993 | stříbrné, bimetalové a zlaté pamětní mince a dukáty s nákladem (běžná a proof kvalita) | veřejná stránka; podmínky použití obrázků jsem nenašel | F4: „Chybí mi“ pro české pamětní mince |
| Mince | ECB: 2€ pamětní mince po rocích | země, náklad, datum vydání, popis motivu | veřejné stránky; podmínky obrázků nenalezeny | F4: seznam 2€ pamětních mincí k odškrtávání, v Evropě oblíbený sběratelský cíl |
| Mince | Wikimedia Commons | fotky oběžných mincí | Commons vede běžné české oběžné mince jako volné (zákon 121/2000 Sb., § 3 a)). Pamětní a sběratelské mince tak volné být nemusí. Licence se kontroluje po souborech. | ilustrační obrázky v katalogu oběžných mincí |
| Mince | Nomisma, OCRE (American Numismatic Society) | antika: římské a řecké typy | otevřená data, licence podle zdroje (CC BY, některé NC) | jen pokud uživatelé budou sbírat antiku |
| Mince | hodnota kovu | cena podle hmotnosti a ryzosti | zdroj ceny kovů vybrat a ověřit podmínky | nápad na později |
| Známky | **Colnect** | největší katalog známek a dalších oborů | API a podmínky se nepodařilo ověřit (stránky mají ochranu proti robotům). Katalog vytvářejí uživatelé. **Kontaktovat Colnect.** | F4 nebo později, podle odpovědi |
| Známky | katalogová čísla Pofis, Michel, Scott, SG, Yvert | odkaz na číslo v katalogu | Katalogy jsou chráněná díla, jejich obsah nepřebíráme. Číslo si uživatel zapíše sám jako svůj údaj. | F2 jako pole |
| Známky | emisní plán České pošty | nové emise | veřejné informace (fakta) | F4, případně do Kalendáře |
| Vlastní | — | — | — | jen AI popis a vlastní pole |

Až bude víc uživatelů, mohou z vlastních záznamů vznikat návrhy do společného katalogu (myšlenka Codexu). Datový model to unese: `catalog_ref` může později ukazovat i na vlastní katalog `pl:…`.

## 9. Skener po vrstvách

Obrazovka skeneru zůstává stejná: kamera hned po otevření, skleněné ovládání, nahoře přepínač režimů a výsledek jako fotka s formulářem pod ní. Mění se **profil skeneru** podle sbírky:

```js
const SCAN_PROFILES = {
  pokemon: { frame: 'card',   steps: ['front'],             modes: ['identify', 'live', 'lot', 'grade'] },
  coins:   { frame: 'circle', steps: ['front', 'back'],     modes: ['identify', 'pile'],  ai: 'coin' },
  stamps:  { frame: 'rect',   steps: ['front', 'back?'],    modes: ['identify', 'sheet'], ai: 'stamp' },
  custom:  { frame: 'free',   steps: ['front', '+'],        modes: ['photo'],             ai: 'describe' },
};
```

| | Mince | Známky | Vlastní |
|---|---|---|---|
| Rámeček | kruh, ořez na kruh | obdélník s volným poměrem stran | žádný, ořez ručně (volitelně) |
| Kroky | líc → „Otoč minci“ (animace otočení) → rub; rub jde přeskočit | přední strana; zadní volitelně (lep, vodoznak) | 1. fotka, pak „+ další fotka“ |
| Kvalita snímku | kontrola rozmazání a odlesku z gradingu (`v2-grade-quality.js`), přisvícení, rada „rozptýlené světlo, ne blesk“ | rozmazání; tmavá podložka zlepší ořez | rozmazání |
| Automatická spoušť | když je kruh stabilní a ostrý 0,6 s | když je obdélník stabilní a ostrý | ne, tlačítko |
| AI čte | zemi, nominál + měnu, rok, značku mincovny, opis (text kolem okraje), motiv, odhad materiálu a typu | zemi (podle textu „ČESKOSLOVENSKO“ a podobně), nominál, rok, motiv, barvu, razítko ano/ne (+ čitelné místo a datum), typ | návrh názvu, typu, období, materiálu, štítků a krátkého popisu |
| Katalog | F4: Numista nebo číselník ČSR–ČR podle země, nominálu a roku → výběr s N# | F4 podle odpovědi Colnectu | — |
| Hromadně (F3) | „Hromada“: mince na stole → detekce kruhů → koncept pro každou | „Stránka alba“: zásobník s černými proužky → detekce obdélníků → koncepty | — |

**Pravidla:**

1. **Bez potvrzení se nic neuloží.** Výsledek je předvyplněný formulář s tlačítky „Uložit“ a „Uložit a skenovat další“. U Pokémona zůstává dnešní logika jistoty (číslo karty + model, dvojčata jdou vždy k uživateli).
2. Pole s nízkou jistotou AI nechá prázdné a připíše, co viděla („rok nečitelný, možná 196?“). Hádat nemá.
3. AI vrací jen JSON s klíči šablony a jistotou ke každému poli. Prompty budou v `server/items/scan-prompts.mjs`. Infrastruktura zůstává ze `scan-ai.mjs`: `photoOf`, `imageSize`, `extractJson`, limit dotazů na uživatele.
4. **Hlídání chybné sbírky:** když detektor karet uvidí v jiné sbírce Pokémon kartu, nabídne „Vypadá to na Pokémon kartu, přepnout do Pokémona?“. Totéž funguje opačně pro minci nebo známku v Pokémon skeneru.
5. **Hromadné režimy** vytvoří koncepty, žádné hotové předměty. Každý výřez se ukáže k potvrzení a žádný se neztratí potichu.

**Experiment (F3+): měřítko podle karty.**

- Pokémon karta má 63 × 88 mm a detektor karet ji spolehlivě najde. Když člověk položí minci nebo známku vedle karty, známe počet pixelů na milimetr.
- Z toho jde odhadnout průměr mince.
- U známky jde spočítat zoubky na 2 cm, tedy zoubkování: periodicita podél okraje přes FFT.
- Přesnost neznáme. Nejdřív se změří na testovací sadě. Do formuláře se hodnota zapíše jen jako návrh ✦.

**Detekce pro hromadné režimy se musí změřit, ne předpokládat.**

- QuadDet z CardCorpus je trénovaný na karty. Jestli najde známky, nevíme.
- Pro zásobník s černými proužky stačí nejspíš klasická detekce obrysů, protože kontrast je vysoký.
- Pro mince na stole Houghova transformace kruhů nebo obrysy + kruhovitost v JS.
- Rámečky od AI jsou záloha.

**Testovací sady** po vzoru `runtime/scan-testset/`:

- `runtime/scan-testset-coins/` a `runtime/scan-testset-stamps/`, 25 skutečných fotek každá. Ideálně uživatelovy vlastní mince a známky, různé země, stavy a světlo.
- Metrika: správně vyplněná pole (země, nominál, rok) a počet „sebejistě špatně“ vyplněných polí, kterých má být 0.
- Na této sadě se porovnají 2–3 modely, než se vybere výchozí. U karet vyhrál kimi-k3, ale opisy mincí jsou latinsky, německy a starou češtinou, takže výsledek může být jiný.

## 10. Fáze

| Fáze | Obsah | Hotovo, když |
|---|---|---|
| **F1 Přepínač + vlastní sbírka** | Migrace 21. Úložiště fotek na disku a kvóty. API sbírek a předmětů. Historie změn. Přepínač v logu (panel, rail, telefon). Palety a značky. `navSections` podle schopností. Obrazovky Přehled, Předměty (mřížka a seznam, filtry v jednom řádku), detail, formulář, Alba, Hledám, Hodnota, export CSV + ZIP. Skener „Vyfotit předmět“ (bez AI). | Pokémon část beze změny: testy prochází a snímky obrazovek `scripts/wiki-screens.mjs` jsou stejné. Vlastní sbírka od založení přes 10 předmětů s fotkami po export do 5 minut. Fotky bez EXIF. Kontrast palet prochází testem. |
| **F2 Mince a známky** | Šablony, stupnice stavu, tvary dlaždic, rámečky ve skeneru, focení obou stran, AI předvyplnění (prompty + srovnání modelů na testovacích sadách), fulltext, seznam zemí a měn. | Na testovacích sadách ≥ 80 % správně vyplněných polí země, nominál, rok a 0 sebejistě špatných. Přidání mince z fotky do 20 s. |
| **F3 Hromadně** | Hromada mincí, stránka alba se známkami, koncepty. Experiment s měřítkem podle karty. | Na 10 fotkách stránek alba se nepotichu ztratí 0 známek. |
| **F4 Katalogy** | Numista (po přečtení podmínek a s API klíčem), číselník ČSR–ČR–SR, „Chybí mi“ pro sady, import exportů z Numisty a Colnectu, rozhodnutí o Colnectu. | Mince určená z fotky dostane návrh typu s N# a „Chybí mi“ ukáže chybějící pamětní mince. |
| **F5 Market a vitrína** | Veřejná vitrína po sbírkách na `/u/<handle>` (opt-in, bez cen a umístění), „Hledám“ viditelné pro ostatní, později výměny. | Soukromá data se ve vitríně neobjeví (test). |

F1 se dá vydat samostatně. Jde o nové soubory, ale sahá do sdílených `app.js`, `ui.js`, `app.css`, `tokens.css` a `sw.js` (nové moduly do seznamu shellu, další cache `shell-54` podle posledního známého stavu). Vydání se proto musí sladit s ostatními sezeními a stavět nad aktuálním živým releasem.

## 11. Rizika a otevřené otázky

**Rizika:**

- **Sdílené soubory.** Přepínač sahá do hlavičky shellu (`ensureShell`) a do `navSections`, `anchor` a `route`. Ostatní sezení tam mívají nevydané změny. Před sestavením vydání porovnat s live a postupovat podle `pokelandia-deploy`.
- **Disk VPS.** Fotky jsou nejrychleji rostoucí data. Proto úložiště mimo databázi, kvóty a hlídání zaplnění.
- **Slovník.** Ve sdílených komponentách (hledání, prázdné stavy, toasty, „Přidat kartu“) je „karta“ napevno. Slovník sbírky musí projít jen sdílenými komponentami. Pokémon obrazovky se nemění.
- **Verze na serveru.** Node 24.14 / SQLite 3.51.2: `json_valid` je v pořádku, FTS5 ověřit, v triggerech nepoužívat kvalifikované názvy tabulek.

**Otevřené otázky pro tebe:**

1. **Název v hlavičce.** V panelu bych ukazoval název sbírky („Mince ▾“) a „Pokelandia“ nechal jako název aplikace v titulku a PWA. Chceš časem neutrální zastřešující značku s Pokelandií jako Pokémon sbírkou, nebo zůstane Pokelandia pro všechno?
2. **Víc sbírek stejného druhu.** Navrhuju povolit. Je to jen řádek v `spaces`.
3. **Testovací fotky.** Máš doma pár mincí a známek, které můžeš nafotit do testovacích sad? Výrazně to zpřesní volbu AI modelu.
4. **Placené katalogy.** Numista hledání podle obrázku stojí minimálně 100 € měsíčně. Navrhuju ho nepoužívat, dokud nebude dost uživatelů mincí.

## 12. Další karetní hry

Doplněno 29. 11. 2026 na základě dotazu, jak přidat Magic, Yu-Gi-Oh! a další hry.

### Shrnutí

- **Karetní hra není vlastní sbírka, je to další katalog vedle Pokémona.** Využije všechno, co Pokémon už umí:
  - edice, Vlastním a Chybí mi;
  - kusy, binder, hodnota, wishlist a výměny;
  - import, skener i grading.

  V přepínači v logu je to sbírka „Magic“ nebo „Yu-Gi-Oh!“ se stejným rozvržením jako Pokémon.
- **Ceny máme pro všechny hry z jednoho zdroje.** Cardmarket zveřejňuje denní ceník (`price_guide_<hra>.json`), seznam karet (`products_singles_<hra>.json`) a seznam zapečetěných produktů (`products_nonsingles_<hra>.json`) pro každou hru. Formát je stejný, jaký dnes čte `server/cardmarket.mjs` pro Pokémon (hra 6). Ověřeno přímo 29. 11. 2026, čísla her jsou v tabulce níže.
- **Katalogy karet:**
  - Magic: Scryfall, výborná data;
  - Yu-Gi-Oh!: YGOPRODeck, dobrá data;
  - One Piece, Lorcana, Flesh and Blood a Digimon: komunitní zdroje, pro začátek dostačující;
  - menší hry: zatím jen ceník Cardmarketu.
- **Doporučené pořadí:** Magic → Yu-Gi-Oh! → One Piece. Pak podle zájmu Lorcana, Flesh and Blood, Digimon, Star Wars Unlimited, Riftbound a Gundam.

### Které hry a proč

| Hra | Proč | Cardmarket (číslo hry) | Pořadí |
|---|---|---|---|
| **Magic: The Gathering** | Na TCGplayeru č. 1 podle tržeb ve 3. čtvrtletí 2025. Velká hráčská i sběratelská scéna v EU. Nejlepší otevřená data ze všech her. | 1 (seznam karet 20,9 MB) | **1.** |
| **Yu-Gi-Oh!** | Tradiční trojka (TCGplayer, 3. čtvrtletí 2025). Silná v Evropě. Kód tisku je vytištěný na každé kartě, takže skener je nejpřesnější. | 3 (14,9 MB) | **2.** |
| **One Piece** | Ve 4. čtvrtletí 2025 předběhl na TCGplayeru Yu-Gi-Oh! a byl třetí. Rychle roste. Kód tisku je na kartě. | 18 | **3.** |
| Disney Lorcana | Dostupné API, ale podle komentářů popularita klesá. | 19 | podle zájmu |
| Flesh and Blood | Otevřená databáze karet na GitHubu. | 16 | podle zájmu |
| Digimon | Veřejné API bez klíče. | 17 | podle zájmu |
| Star Wars Unlimited, Riftbound (League of Legends), Gundam, Dragon Ball Super | Ceník na Cardmarketu existuje. Zdroj katalogu jsem zatím neověřil. Riftbound byl mezi deseti nejprodávanějšími edicemi roku 2025 na TCGplayeru. | 21, 22, 24, 13 | později |
| Sportovní karty, samolepky Panini | Volný katalog neexistuje. | — | jako vlastní sbírka se šablonou |

Další hry s ceníkem na Cardmarketu: World of Warcraft (2), The Spoils (5), Force of Will (7), Cardfight!! Vanguard (8), Final Fantasy (9), Weiss Schwarz (10), Dragoborne (11), My Little Pony (12), Star Wars: Destiny (15), Battle Spirits Saga (20), Cyberpunk (23), Sorcery: Contested Realm (25).

### Kde vzít data

| Hra | Katalog (edice, karty, tisky) | Ceny | Obrázky | Spojení s Cardmarketem |
|---|---|---|---|---|
| Magic | **Scryfall**, denní hromadné soubory: `default_cards` 81 MB komprimovaně, `all_cards` 408 MB se všemi jazyky. Podmínky: data nezpoplatnit, jen je nepřebalovat a přidat vlastní hodnotu, Scryfall nepoužít jako doporučení. Mezi dotazy na API 50–100 ms, hromadné soubory pro vše velké. Alternativa: MTGJSON (kód MIT; licenci cenových dat jsem neověřil). | Cardmarket (hra 1). Scryfall má i EUR a USD ceny, ale aktualizuje je jen jednou denně. | CDN Scryfallu (`cards.scryfall.io`), bez limitu API. Musí být vidět autor ilustrace a zdroj, obrázek se neořezává. **Neukládat k nám**, katalog je asi 2–3× větší než Pokémon (odhad). | **Triviální:** každý tisk ve Scryfallu má `cardmarket_id` (= `idProduct`). Ověřeno na kartě Lightning Bolt. |
| Yu-Gi-Oh! | **YGOPRODeck API v7**: 1 038 edic, 38 871 záznamů karta v edici, tedy tisků podle kódu (ověřeno). Limit 20 dotazů/s, při překročení blokace na hodinu. | Cardmarket (hra 3). YGOPRODeck má navíc orientační ceny z Cardmarketu, TCGplayeru a eBay. | YGOPRODeck **zakazuje přímé odkazy** na obrázky. Je potřeba je jednou stáhnout a hostovat u nás. Odhad 1–1,5 GB, nutno zkontrolovat místo na disku. | Bez ID. Párovat podle jména + kódu tisku (`LOB-EN001`) uvnitř edice, nejisté případy jako u Pokémona (`cardmarket_picks`). |
| One Piece | **Postaveno jen ze seznamů Cardmarketu** (29. 11. 2026, `server/op-build.mjs`): názvy obsahují kód („Roronoa Zoro (OP01-001)“), každý produkt je jeden tisk (běžný, paralelní V.2, dotisk, asijský). 63 edic, 3 608 kódů, 13 138 tisků. Katalog se obnovuje denně se stejnými soubory, nová edice naskočí sama. optcgapi.com nepoužíváme (podmínky nezveřejněné). Rarita na Cardmarketu není. | Cardmarket (hra 18), přímo podle `idProduct` | nemáme licenci, aplikace ukáže zástupný obrázek | přímo (`idProduct`) |
| Lorcana | Lorcast API (`api.lorcast.com`): zdarma, 27 edic (ověřeno). Podmínky jsem nenašel. | Cardmarket (hra 19) | z Lorcastu, podmínky ověřit | jméno + číslo |
| Flesh and Blood | the-fab-cube/flesh-and-blood-cards: JSON a CSV na GitHubu, aktivně udržované (poslední změna 5. 11. 2026). **Repozitář nemá licenční soubor.** Platí zásady duševního vlastnictví Legend Story Studios. | Cardmarket (hra 16) | ověřit | podle kódu (`WTR001`) |
| Digimon | digimoncard.io veřejné API bez klíče (ověřeno). | Cardmarket (hra 17) | ověřit | podle kódu v názvu („Yokomon (BT1-001)“) |
| Ostatní | zatím jen seznam produktů z Cardmarketu (jméno, edice, často kód) | Cardmarket | — | přímo |

**Placené agregátory, se kterými zatím nepočítám:**

- JustTCG, Scrydex, tcgapi a podobné. Mají malé volné kvóty (kolem 100–200 dotazů denně), takže mají smysl nanejvýš jako záloha.
- Cardmarket pokrývá ceny všech her zdarma a v jednom formátu.

**Import existujících sbírek („kolekcí“ z jiných aplikací):**

- **Magic:** běžné aplikace (ManaBox, Moxfield, Archidekt, Deckbox, Delver Lens, Dragon Shield) exportují CSV se Scryfall ID nebo s kódem edice a číslem karty. Párování je tím jednoduché, formáty ale ověřit na vzorcích.
- **Všechny hry:** export vlastního zboží z Cardmarketu má `idProduct` a hodí se tedy pro všechny hry.
- **Collectr a TCGplayer:** jejich exporty už pro Pokémon umíme a obsahují i další hry. Importér je jen rozdělí podle sloupce s hrou.

### Jak to zapadne do aplikace

- **Sbírka druhu „karetní hra“** je vestavěná jako Pokémon, nemá řádek v `spaces`. Zapne se přes „+ Nová sbírka → Karetní hra → Magic“ a uloží se do `users.space_order` jako `tcg:mtg`.
- **Katalog ve stejných tabulkách jako Pokémon**, stejným postupem jako japonské karty:
  - ID mají předponu: `mtg-…`, `ygo-…`, `op-…`;
  - hru určuje vedlejší tabulka `set_games(set_id, game)`;
  - edice bez řádku je Pokémon, takže se nic nemusí doplňovat ke stávajícím datům;
  - každý dotaz do katalogu filtruje podle aktivní hry, stejně jako dnes `set_langs` a `lang_hidden`;
  - index `set_games(game, set_id)`, aby se Pokémon dotazy nezpomalily.

  Díky tomu fungují `holdings`, `copies`, wishlist, výměny, historie změn i hodnota bez nových tabulek.
- **Tisky sedí do dnešního modelu.** Tabulka `printings(card_id, variant, edition, lang)`:
  - Magic: `variant` = provedení (nonfoil, foil, etched), `lang` = jazyk;
  - Yu-Gi-Oh!: `variant` = vzácnost, `edition` = 1st Edition, Unlimited nebo Limited;
  - One Piece: `variant` = běžná nebo paralelní verze.
- **Adaptér pro každou hru** v `server/games/<hra>/`:
  - stavba katalogu (`scripts/build-<hra>-catalog.mjs` → `data/<hra>-catalog.json.gz`, načtení s otiskem verze jako u JP);
  - párování na Cardmarket;
  - pravidla tisků;
  - čtečka kódu pro skener;
  - seznam schopností;
  - rozměr karty.
- **Schopnosti podle hry:**
  - jen pro Pokémon: Pokédex, druhy, statistiky balíčků a japonský katalog;
  - pro všechny hry: grading, protože centrování a rohy se měří na okraji karty;
  - rozměr se liší: Magic a Pokémon mají 63 × 88 mm, Yu-Gi-Oh! 59 × 86 mm. Rámeček skeneru a šablona gradingu ho musí brát z adaptéru.
- **Místo:**
  - obrázky Magicu se neukládají, jdou z CDN Scryfallu;
  - historie cen se nedopočítává zpětně, začne dnem zapnutí hry;
  - obrázky Yu-Gi-Oh! se uložit musí, kvóty disku hlídat.

### Skener pro karetní hry

Pořadí rozhodování je stejné jako u Pokémona, jen čtečka kódu je pro každou hru jiná (dnešní `readNumbers` v `server/scan.mjs` je napsaná pro Pokémon):

| Hra | Co je vytištěné | Jak jistá je identifikace |
|---|---|---|
| Yu-Gi-Oh! | kód tisku vpravo pod ilustrací („LOB-EN001“) + 8místné heslo vlevo dole | kód určí edici a kartu přesně; vzácnost potvrdí model nebo uživatel |
| One Piece | „OP01-001“ vpravo dole + písmeno vzácnosti | kód přesně; paralelní verzi rozliší obrázek |
| Lorcana | „123/204 · EN · 1“ vlevo dole | přesně, „enchanted“ verze mají vlastní čísla |
| Magic od roku 2014 | číslo karty, vzácnost, kód edice a jazyk vlevo dole | přesně, pokud se přečte; jinak jméno + model |
| Magic starší | jméno a symbol edice, číslo dříve chybí nebo je drobné | jméno → desítky dotisků → model obrázku, nejistotu rozhodne uživatel |
| Flesh and Blood, Digimon, Gundam, SWU | kód tisku („WTR001“, „BT1-001“, „GD01-001“, „SOR 001/252“) | přesně podle kódu, provedení (foil a další) podle obrázku |

**Postup:**

1. Kód z OCR.
2. Jméno z OCR → kandidáti.
3. Model obrázku seřadí kandidáty.
4. AI jako rozhodčí.
5. Nejistý výsledek vybírá uživatel.

Platí stejné pravidlo jako u Pokémona: **porovnání obrázku samo nikdy nerozhoduje.**

**Modely obrázku se musí změřit na každou hru zvlášť:**

- Detektor QuadDet z CardCorpus je trénovaný na Pokémon karty. Na Magic (černé a bílé rámečky) a menší Yu-Gi-Oh! může selhávat.
- Na Hugging Face jsou detektory rohů pro víc her, například `jackttv/card-scanner-yolo-pose` (9 her včetně Magicu a Yu-Gi-Oh!) a `duclvQ/tcg-card-detector`. Licence a přesnost jsem neověřoval.
- Matcher potřebuje vlastní index pro každou hru.
- U Magicu se stejná ilustrace často opakuje v mnoha edicích, takže rozhoduje kód nebo symbol edice.

**Rozpoznání hry podle rubu karty:** Pokémon má modrý rub, Magic hnědý a Yu-Gi-Oh! vlastní vzor. Jednoduchý klasifikátor, případně přečtený kód, nabídne „Tohle je Yu-Gi-Oh! karta, přepnout?“. Totéž pravidlo jako u mincí v kapitole 9.

**Testovací sady:** 25 skutečných fotek na každou hru po vzoru `runtime/scan-testset/`, cíl 0 automaticky špatně.

### Fáze karetních her

| Fáze | Obsah | Hotovo, když |
|---|---|---|
| **H0 Zobecnění** | `set_games`, filtr hry ve všech dotazech katalogu, rozhraní adaptéru, Cardmarket pro libovolné číslo hry, rozměr karty z adaptéru. Potřebuje přepínač v logu z F1. | Pokémon beze změny: testy a snímky obrazovek stejné, rychlost dotazů katalogu stejná. |
| **H1 Magic** | Katalog ze Scryfallu, ceny z Cardmarketu přes `cardmarket_id`, obrázky z CDN se jménem autora, provedení a jazyky, import z ManaBox, Moxfield a Cardmarketu, čtečka kódu a jména, testovací sada. | Sbírka 1 000 karet z exportu ManaBoxu je naimportovaná s ≥ 98 % spárovaných tisků a oceněná v EUR. |
| **H2 Yu-Gi-Oh!** | YGOPRODeck, obrázky uložené u nás, vzácnosti a edice, párování s Cardmarketem, čtečka kódu. | Na testovací sadě kód přečtený u ≥ 90 % fotek a 0 automaticky špatně. |
| **H3 One Piece** a další | Podle zájmu, nejdřív hry s kódem na kartě. | — |

H0 a H1 jdou dělat souběžně s F2 (mince a známky), protože se dotýkají jiných souborů. Jen přepínač v logu (F1) musí být hotový dřív.

## Zdroje

- [Scryfall API](https://scryfall.com/docs/api) · [Scryfall – limity](https://scryfall.com/docs/api/rate-limits) · [Scryfall – hromadná data](https://scryfall.com/docs/api/bulk-data)
- [MTGJSON](https://mtgjson.com/) · [MTGJSON FAQ](https://mtgjson.com/faq/)
- [YGOPRODeck API](https://ygoprodeck.com/api-guide/)
- [optcgapi.com](https://optcgapi.com) · [Lorcast](https://lorcast.com) · [the-fab-cube/flesh-and-blood-cards](https://github.com/the-fab-cube/flesh-and-blood-cards) · [Digimon TCG API](https://publicapis.dev/resource/digimon-tcg/89331291-e8da-4ad1-b9f8-0a9318c605dc)
- [Cardmarket – Price Guide (API 2.0)](https://api.cardmarket.com/ws/documentation/API_2.0:PriceGuide) · veřejné soubory `downloads.s3.cardmarket.com/productCatalog/…` (ověřeno přímo)
- [TCGplayer – nejprodávanější hry 3. čtvrtletí 2025](https://seller.tcgplayer.com/blog/bestselling-trading-card-games-q3-2025) · [TCGplayer – nejprodávanější hry 3. čtvrtletí 2026](https://seller.tcgplayer.com/blog/best-selling-trading-card-games-q3-2026) · [One Piece předběhl Yu-Gi-Oh!](https://www.misprint.com/posts/one-piece-tcg-overtook-yugioh-number-3) · [TCGplayer – katalog 2025](https://seller.tcgplayer.com/blog/tcgplayer-catalog-highlights-for-2025)
- [jackttv/card-scanner-yolo-pose](https://huggingface.co/jackttv/card-scanner-yolo-pose) · [duclvQ/tcg-card-detector](https://huggingface.co/duclvQ/tcg-card-detector)
- [Wikidata P10205 Numista ID](https://www.wikidata.org/wiki/Property:P10205) · [ČNB – náklady pamětních mincí od 1993](https://www.cnb.cz/cs/bankovky-a-mince/numizmatika/naklady-ceskych-pametnich-a-obchodnich-minci-od-roku-1993/) · [ECB – 2€ pamětní mince](https://www.ecb.europa.eu/euro/coins/comm/html/index.en.html) · [Commons – měny v Evropě](https://c.enwp.org/wiki/Commons:Currency/Europe) · [Nomisma](https://nomisma.org/datasets)
- [Numista API – ceník](https://en.numista.com/api/pricing.php) (údaje převzaté z výsledků vyhledávání, stránka sama vrací 403) · [Numista ToU (PDF)](https://de.numista.com/Numista%20ToU.pdf) (nenačteno, přečíst)
- [Colnect – Wikipedie](https://en.wikipedia.org/wiki/Colnect) (katalog vytvářejí sběratelé; podmínky API neověřeny)
- Kód: `public/app.js` (`navSections`, `ensureShell`), `public/tokens.css`, `server/migrations.mjs`, `server/v2/copies.mjs`, `server/scan-ai.mjs`, `public/scan-detect.js`, `design/SKENER-MODEL.md`
