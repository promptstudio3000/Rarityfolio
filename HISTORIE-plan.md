# Historie · plán stránky

**Cíl.** Nová stránka **Historie / History** ukáže 30 let Pokémon TCG na jedné interaktivní ose. Sběratel na ní uvidí, kdy vyšla která edice, kdy přišla která mechanika, rarita nebo typ produktu a co na co navazovalo. Stránka propojí historii s jeho sbírkou a katalogem. Fakta, zdroje a sporná data jsou v [podkladech z rešerše](HISTORIE-podklady.md), výsledek etapy H0 v [reportu H0](HISTORIE-H0.md).

**V1 a V2.** Historie vzniká ve sdíleném kódu (`public/history.js`) a v navigaci V1. Modul V2 (`public-v2/v2.js`) přebírá navigaci a pohledy V1, takže stránka je od prvního dne i ve V2. Data ohlášených edic může později využít kalendář sběratele z fáze P5 ([strategie V2](STRATEGIE-SBERATEL.md)).

**Katalog od 22. 11. 2026 pokrývá všechny anglické éry** (202 edic, 21 439 karet). Mimo katalog zůstávají jen čtyři drobná vydání TCGdex: `wp`, `jumbo`, `sp` a `rc`. Radiant Collection je v katalogu součástí Legendary Treasures. Kroužky kompletace, Moje, ukázky karet i hledání Pokémona proto fungují pro celou historii.

Žádný nalezený web nespojuje edice, mechaniky, rarity a produkty do jedné osy s vazbami. Bulbapedia má nejúplnější fakta, Bill's Archive interaktivní kalendář edic a Card Codex vyprávění po érách. Spojení těchto pohledů a propojení s vlastní sbírkou bude přidaná hodnota Pokelandie.

## 1. Co sběratel na stránce udělá

1. Projde historii po érách a rocích od japonského Expansion Packu (1996) po Delta Reign (2026) a ohlášenou Flowing Fists (2027).
2. Přepínačem zvolí **Vše · Edice · Karty · Produkty · Linie**.
3. Klepne na mechaniku, například VSTAR. Uvidí, kdy a ve které edici přišla, co ji předcházelo a co ji nahradilo, a ukázky karet z katalogu.
4. Klepne na edici. Uvidí datum vydání, japonský originál a zpoždění za Japonskem, počet karet, co edice přinesla, vydané produkty a svou kompletaci. Edici může otevřít.
5. Zapne **Moje** a uvidí, z kterých období jeho karty pocházejí.
6. Vyhledá Pokémona, například Umbreon, a uvidí jeho výskyty na ose.
7. Pošle odkaz na konkrétní místo, například `#history?view=cards&focus=m-vstar`.

## 2. Rozsah Historie v1

| Součást | V1 (vydání v2) | Později |
|---|---|---|
| Anglické edice | Všech 204 anglických vydání z TCGdex (bez TCG Pocket a `misc`) včetně promo, energií, POP, trenérských sad a McDonald's. Drobná vydání jsou ve výchozím zobrazení sbalená. Ohlášené edice s oficiálním zdrojem se zobrazí čárkovaně. | – |
| Japonsko | U každé hlavní EN edice japonské originály (název, datum, vztah: přímý / sloučený / část) a zpoždění v týdnech. Volitelné značky JP na ose. | Samostatná japonská dráha se všemi 204+ JP edicemi, CN |
| Karty | 33 milníků mechanik a 23 milníků rarit a úprav tisku (stav H0). Ukázky karet z katalogu pro všechny éry. | – |
| Produkty | 27 milníků typů produktů a ke každé edici z let 2020–2026 konkrétní balení z katalogu (225 položek) | Historická balení před rokem 2020 |
| Linie | 13 linií se vztahy nástupce, návrat, dotisk, výročí a pokračování | Linie vytvořené uživatelem |
| Pravidla | Vydavatelé, formáty, regulační značky a pravidla prvního tahu jako samostatná dráha | Rotace po sezónách |
| Sbírka | Překryv **Moje** s kompletací a rozložením karet po letech pro všechny éry | – |
| Hledání Pokémona | Výskyty v celém katalogu podle druhu (`dex` z `data/card-traits.json.gz`), jinak podle jména | První karta každého druhu jako samostatný pohled |
| Správa | Kurátorský soubor JSON a ruční běh skriptu | Editor milníků v administraci |

## 3. Navigace a adresa

- Cesta `#history`, parametry `view` (all | sets | cards | products | lines), `zoom` (eras | years | detail), `era`, `focus` (ID uzlu), `q`, `mine`, `kinds`, `jp`.
- V navigaci jde do skupiny **Katalog** jako Edice · Karty · **Historie** · Skener, s ikonou `clock` z `ui.js`. Na telefonu patří pod záložku Katalog (`tabFor`).
- Zpět a vpřed v prohlížeči vrací předchozí pohled. Výběr uzlu mění jen `focus` přes `history.replaceState`.
- Křížové odkazy:
  - hero stránky edice dostane odkaz „V historii“ (`focus=<set>`);
  - štítek rarity v detailu karty vede na milník rarity;
  - typ produktu v Produktech vede na milník typu produktu.

## 4. Rozvržení obrazovky

### 4.1 Hero s pruhem ér

Noční plocha (`--night`) s nadpisem **Historie** a podtitulem „30 let Pokémon TCG · 204 edic · 1996–2026“. Čísla se počítají z dat.

Pod nadpisem je **pruh ér**, interaktivní minimapa. Začíná v říjnu 1996 a končí dnešním datem s přesahem do ohlášených vydání.

- Každá éra je barevný úsek. Každé vydání je svislá značka, jejíž výška odpovídá počtu karet. Milníky jsou tečky nad pruhem.
- Značka **Dnes** ukazuje aktuální datum.
- Na pruhu je okno s právě viditelným úsekem osy. Lze ho táhnout, kliknutí na éru přeskočí na její začátek.
- Na telefonu se 30 let vejde do šířky obrazovky, asi 11 px na rok. Klepnutí na éru přeskočí.

Pod pruhem jsou čtyři skleněné statistiky (`.glass-stat`): edice · karty · mechaniky · roky. Podle TCGdex mají anglické edice dohromady 19 188 tištěných čísel, s secret kartami 21 499 karet.

### 4.2 Lišta nástrojů

Jeden řádek podle design systému:

- **Hledání** prohledává edice, kódy, mechaniky, rarity, produkty a Pokémony.
- **Filtry** se otevírají v sheetu: éra/série, typ vydání (hlavní, speciální, podedice, promo, energie, POP, trenérské sady, McDonald's, ohlášené), dráhy (mechaniky, rarity, produkty, pravidla, vydavatelé), jen edice v katalogu a japonské originály.
- **Moje** je přepínač.

Pod lištou je segmentový přepínač **Vše · Edice · Karty · Produkty · Linie**, na telefonu vodorovně posuvný. Přiblížení **Éry · Roky · Detail** je vpravo, na telefonu v sheetu filtrů. Aktivní filtry jsou odstranitelné pilulky.

### 4.3 Hlavní osa (Vše, Edice, Karty, Produkty)

Svislá osa s lepícími záhlavími roků a sekcemi ér. Éra má krátké shrnutí o 1–2 větách a souhrn: počet edic a co přinesla.

```
Desktop ≥ 1100 px                                   Telefon < 768 px
┌──────────────────────────────────────────────┐    ┌──────────────────────┐
│ HERO  Historie · 30 let · 204 edic           │    │ Historie             │
│ ▓▓▓░░▒▒▒▒▒▓▓▓▓░░░▒▒▒▒▓▓▓▓▓░░░▒▒▒▓▓  [okno]   │    │ ▓▓░▒▒▓▓░▒▒▓▓░▒▓ Dnes  │
│ [204 edic] [21 tis. karet] [60 milníků]      │    │ [hledat]   [≡] [Moje]│
├──────────────────────────────────────────────┤    │ Vše Edice Karty Pro… │
│ [hledat…………] [Filtry] [Moje]   Éry Roky Det. │    ├──────────────────────┤
│ Vše · Edice · Karty · Produkty · Linie       │    │ 2022 ── Sword&Shield │
├────────────────────┬───┬─────────────────────┤    │ │●  Brilliant Stars  │
│ 2022  Sword&Shield │   │                     │    │ │   BRS · 25. 2.     │
│ ┌────────────────┐ │ ● │ ┌─────────────────┐ │    │ │   NOVĚ: VSTAR      │
│ │logo Brilliant  │─┼───┼─│ MECHANIKA VSTAR │ │    │ │◆  VSTAR            │
│ │Stars · BRS     │ │   │ │ ukázky karet ▢▢▢│ │    │ │   mechanika · BRS  │
│ │25. 2. · 172+14 │ │   │ └─────────────────┘ │    │ │●  Astral Radiance  │
│ │◔ 41 % [Otevřít]│ │ ● │ ┌─────────────────┐ │    │ │◆  Radiant Pokémon  │
│ └────────────────┘ │   │ │ RARITA Trainer  │ │    │ │▣  Booster Bundle   │
│                    │   │ │ Gallery         │ │    │ │   produkt · LOR    │
└────────────────────┴───┴─────────────────────┘    └──────────────────────┘
```

**Šířky.**

- Desktop ≥ 1100 px má tři sloupce: vlevo edice, uprostřed osa s daty, vpravo milníky karet, produktů a pravidel.
- Tablet 768–1099 px má osu vlevo a uzly vpravo. Dráhu rozliší barevná tečka a ikona.
- Telefon má jeden sloupec s osou u levého okraje.

**Rozložení.** Všechny události jsou jeden chronologický seznam. Každá dostane sloupec podle dráhy (`grid-column`). Dráhy tak není potřeba zarovnávat podle pixelů a pořadí čtení odpovídá času.

**Přiblížení.**

- **Éry:** jedna velká karta na éru s mini-pruhem, klíčovými novinkami a počtem edic. Klepnutím se přiblíží na roky.
- **Roky (výchozí):** hlavní a speciální edice a milníky. Promo, energie a drobná vydání se v roce sbalí do pilulky „+3 další vydání“.
- **Detail:** vše, včetně podedic (TG, GG, Shiny Vault, Classic Collection), trenérských sad, McDonald's a balení k jednotlivým edicím.

**Uzel edice.**

- Logo (lokální WebP) nebo symbol, název, kód, datum s přesností (den, nebo „VII/2003“ se značkou ≈) a počet karet (tištěný + secret).
- Štítky novinek „Nově: VSTAR“ vedou na milník.
- Edice v katalogu mají kroužek kompletace a šipku na stránku edice. Edice mimo katalog mají tlumený štítek „Mimo katalog“ a otevírají jen detail.

**Uzel milníku.**

- Ikona a barva dráhy, eyebrow (MECHANIKA · RARITA · PRODUKT · PRAVIDLA · VYDAVATEL), název a jeden řádek popisu.
- Až tři náhledy karet v poměru 63 : 88 a štítek „Navazuje na …“.

**Produkty.** Pohled Produkty ukazuje milníky typů balení. Pod edicí ukazuje sbalenou skupinu „Phantasmal Flames · 8 balení“ s náhledy z `public/assets/origins`, která vede do Produktů.

**Spor o datum.** Uzel se sporným datem má značku „≈“ a v detailu všechny hodnoty se zdroji.

### 4.4 Linie: co na co navazovalo

Pohled **Linie** zobrazí 13 linií z podkladů, například pravidlové Pokémony od ex 2003 po Mega ex 2025, shiny linii, dotisky a výročí, galerie, lesklé úpravy nebo vývoj balíčků.

- Na desktopu jsou linie vodorovné dráhy pod společnou časovou osou se stejným měřítkem jako pruh ér. Vznikne tak roadmapa podobná Ganttovu diagramu. Uzly spojují křivky se štítkem vztahu: nahrazuje, návrat, dotisk, výročí, pokračování.
- Na telefonu je každá linie svislý krokový seznam v panelu.
- Výběr uzlu v hlavní ose zvýrazní jeho předchůdce a nástupce a ostatní uzly ztlumí. Na desktopu se mezi sloupci dokreslí spojnice (SVG, `aria-hidden`). Detail uvádí stejné vazby textem.

### 4.5 Detail (sheet)

Na telefonu se detail otevře jako spodní sheet, od 640 px jako dialog. Používá stávající `modal()`.

**Edice:**

- logo, název, kód, éra a série;
- datum EN s přesností, japonské originály s daty, vztahem a zpožděním v týdnech;
- počty karet (tištěný a celkový);
- co edice přinesla a vazby;
- balení s náhledy;
- kompletace uživatele;
- hlavní akce **Otevřít edici**, jediná na obrazovce;
- zdroje drobným písmem s datem kontroly, u sporu všechny hodnoty.

**Milník:**

- dráha, název, datum a první edice;
- 2–3 věty textu česky i anglicky;
- případný konec nebo pauza, například poslední Theme Deck 2020 nebo pauza ACE SPEC;
- ukázky z katalogu, nejvýš šest dlaždic `cardTile`;
- vazby a zdroje.

### 4.6 Moje

Přepínač **Moje** změní zobrazení takto:

- edice z katalogu ukazují kroužek vlastněné / celkem;
- edice bez vlastnictví se ztlumí;
- pruh ér dostane vrstvu s počtem vlastněných karet po letech;
- hero ukáže například „Vaše sbírka: 1999–2026 · nejstarší edice Base Set“ a tlačítko **Přejít na nejstarší**.

Funguje i pro hosta.

### 4.7 Hledání Pokémona

Dotaz na jméno ukáže řádek „Umbreon · poprvé v Neo Discovery (2001) · N karet“. Edice s výskytem dostanou na ose tečku s počtem. Detail zobrazí výskyty po letech s dlaždicemi karet.

Hledání používá číslo druhu z `data/card-traits.json.gz`, takže najde i Umbreon ex, Umbreon VMAX nebo Dark Umbreon. Karty bez přiřazeného druhu hledá podle jména na hranici slova. Mapování dnes pokrývá 8 819 karet původního katalogu. Před H3 se musí přepočítat pro rozšířený katalog.

### 4.8 Vzhled a pohyb

- **Barvy.** Akcent zůstává Master Ball. Éry mají vlastní tlumené tokeny `--era-*` pro proužek a čip, ne celé plochy. Holo přechod je vyhrazen milníkům vzácných rarit (secret, gold, hyper), stejně jako v design systému.
- **Pohyb.**
  - Uzly vjíždějí postupně při zobrazení (IntersectionObserver, `--dur-3`).
  - Osa se při posunu dokresluje přes `animation-timeline: view()`, kde to prohlížeč umí.
  - Okno v pruhu ér plynule sleduje posun.
  - Spojnice linií se vykreslí (`stroke-dashoffset`).
  - Uzel z odkazu `focus` krátce pulzuje.
  - Při `prefers-reduced-motion` se pohyb vypne.
- **Přístupnost.**
  - Rok je `<section>` s nadpisem, události jsou `<ol>` s `<time datetime>`.
  - Úseky pruhu ér jsou tlačítka s `aria-label`, například „Éra Sword & Shield 2019–2023, 26 edic“.
  - Dráha se nerozlišuje jen barvou, vždy má i ikonu a text.
  - Klávesy šipka nahoru a dolů přecházejí mezi uzly, Enter otevře detail.

## 5. Data

### 5.1 Soubory

| Soubor | Obsah |
|---|---|
| `data/history/sources/<datum>/` | Uložené odpovědi TCGdex (MIT): GraphQL EN a JA, série a REST detail edic. `manifest.json` uvádí URL, čas stažení a SHA-256. Vytváří `scripts/history-sources.mjs`. |
| `runtime/history-sources/<datum>/` | Kontrolní zdroje, které se nešíří: pokemon-tcg-data (bez licence), Bulbapedia (CC BY-NC-SA) a stránky Press. Mají stejný manifest. |
| `data/history-curated.json` | Ručně spravované vydavatele, éry s texty cs/en, typy vydání, opravy dat se zdrojem, doplňkové edice (TCG Collector, ohlášené), milníky, linie a vazby |
| `data/history-jp.json` | Japonské originály anglických edic. Vytváří `scripts/history-jp.mjs`, ruční opravy jdou do `jp_manual` v kurátorském souboru. |
| `data/history/dates.json` | Data vydání z každého zdroje a jejich shoda. Zapisuje `history-dates.mjs`. Sestavení a testy tak nepotřebují soukromé kopie z `runtime/`. |
| `public/assets/history.json.gz` | Výstup sestavení pro klienta (stav H1: 40,7 kB). Service worker ho má ukládat stejně jako `offline-catalog.json.gz` (H2). |
| `data/history-catalog-dates.json` | Ověřená data, která se liší od katalogu. Sestavení katalogu je může převzít. |
| `public/assets/sets/<set-id>.webp` | Loga z Edic, žádné samostatné soubory pro Historii. Lokální soubor má 201 z 202 katalogových edic (chybí jen `miscp`, které na ose není). Pokémon TCG Classic a 2020 Energies používají soubory `tcgc-set-*`, Radiant Collection logo Legendary Treasures. Pro `wp`, `sp` a ohlášenou Flowing Fists se zobrazí kód edice a barva éry. |

### 5.2 Schéma

```json
{
  "version": "2026-11-22-history-1",
  "eras": [
    { "id": "swsh", "title": { "cs": "Sword & Shield", "en": "Sword & Shield" },
      "from": "2019-11-15", "to": "2023-01-20", "publisher": "tpci",
      "blurb": { "cs": "…", "en": "…" }, "token": "--era-swsh", "series": ["swsh"] }
  ],
  "sets": [
    { "id": "swsh9", "catalog_id": "swsh9", "name": "Brilliant Stars", "code": "BRS",
      "series": "swsh", "era": "swsh", "kind": "main", "parent": null,
      "date": "2022-02-25", "precision": "day", "date_status": "verified",
      "alt_dates": [], "cards": { "official": 172, "total": 186 },
      "jp": [ { "name": "Star Birth", "date": "2022-01-14", "relation": "direct" } ],
      "art": "/assets/sets/swsh9.webp",
      "introduces": ["m-vstar", "m-trainer-gallery"],
      "sources": ["https://api.tcgdex.net/v2/en/sets/swsh9"] }
  ],
  "milestones": [
    { "id": "m-vstar", "lane": "mechanic",
      "title": { "cs": "Pokémon VSTAR", "en": "Pokémon VSTAR" },
      "summary": { "cs": "…", "en": "…" },
      "date": "2022-02-25", "precision": "day", "set": "swsh9",
      "jp": null, "ended": null,
      "examples": { "rarity": "Holo Rare VSTAR" },
      "sources": ["https://en.wikipedia.org/wiki/List_of_Pok%C3%A9mon_Trading_Card_Game_sets"] }
  ],
  "threads": [
    { "id": "t-rule-box", "lane": "mechanic", "title": { "cs": "Pravidlové Pokémony", "en": "Rule Box Pokémon" },
      "nodes": [ { "ref": "m-ex-2003" }, { "ref": "m-lvx", "relation": "successor" } ] }
  ],
  "links": [ { "from": "base1", "to": "cel25cc", "kind": "reprint" } ]
}
```

Hodnoty `kind`, `lane`, `relation` a `date_status` pocházejí z pevných číselníků. Ukázkový JP údaj pro Brilliant Stars je ilustrační a v H0 se ověří.

- **`kind`:** main | special | subset | promo | energy | pop | trainer-kit | mcdonalds | deck | other | announced.
- **`lane`:** mechanic | rarity | print | product | rule | format | company. Linie mají navíc `set`.
- **`relation`:** successor | revival | reprint | anniversary | continuation | subset | jp-equivalent.
- **`date_status`:** verified | disputed | approximate | announced.

Jméno edice a karty zůstává anglické. Popisy a texty ér jsou česky i anglicky.

### 5.3 Sestavení: `scripts/build-history.mjs` (Node 24, bez závislostí)

Hotovo v H1. Sdílený model je v `history-model.mjs` a kontrolu exportuje `check-history.mjs`. Kroky 1–3 a kontrola pocházejí z etapy H0: `history-sources.mjs` (stažení), `history-dates.mjs` (porovnání dat), `history-jp.mjs` (japonské originály) a `check-history.mjs` (kontrola). `build-history.mjs` je v H1 importuje a doplní kroky 4–7.

1. **Stažení** uloží zdroje do `data/history/sources/<datum>/` a `runtime/history-sources/<datum>/`. Používá nejvýš jeden požadavek za sekundu, timeouty a respektuje `Retry-After`. Sestavení pracuje s uloženým snímkem, takže je výsledek opakovatelný.
2. **Normalizace TCGdex.** Vyřadí `tcgp` a `misc` a určí `kind` podle série a ID: `tk`, `mc`, `pop`, promo (`*p`), energie a podedice TG, GG, SV a CC s vazbou `parent`.
3. **Kontrola dat:**
   - TCGdex se porovná s pokemon-tcg-data (shoda přes zkratku, `ptcgoCode` a jméno), od roku 2017 i s Press, a s ručními opravami;
   - když se zdroje shodují, datum je `verified`;
   - zástupné datum 1. dne měsíce nahradí přesné datum z ruční opravy se zdrojem;
   - nevyřešený rozpor dostane stav `disputed` a uvedou se všechny hodnoty;
   - skript vypíše report rozporů.
4. **Spojení s kurátorským souborem.** Připojí milníky, linie, vazby a JP mapování a ověří všechny odkazy.
5. **Napojení katalogu:**
   - každá katalogová edice musí mít uzel na ose (stav H0: 206/206). Edice TCGdex se napojí přes ID, 4 edice TCG Collector přes `extra_sets`, `miscp` je v katalogu, ale ne na ose;
   - k edicím se připojí balení z `data/origin-products.json` a z tabulky `products` (ID, typ, datum);
   - **datum v Historii a v Edicích musí být stejné**, například oprava Black Bolt / White Flare na 2025-07-18 se promítne do obou míst.
6. **Odvozené ukázky.** Pro milníky rarit a mechanik vybere až šest ukázkových karet z katalogu podle pravidla `examples`. Historické prvenství se nikdy neodvozuje z katalogu. Katalog nemá japonské karty ani všechna promo vydání a názvy rarit se v TCGdex mezi érami liší.
7. **Výstup.** Zapíše `public/assets/history.json.gz` s verzí podle obsahu, bez času sestavení. Stav H1 je 205 kB JSON a 40,7 kB po kompresi.

Další skripty:

- **`scripts/check-history.mjs`** kontroluje:
  - schéma a data ISO;
  - u každé položky alespoň jeden zdroj a texty cs/en;
  - existenci odkazů v liniích a vazbách;
  - neexistenci duplicit;
  - napojení všech katalogových edic;
  - existenci log v `public/assets/sets/`;
  - to, že datum milníku odpovídá datu jeho první edice.
- **Loga** se nestahují. Sestavení jen ověří, že každý uzel s logem odkazuje na existující soubor v `public/assets/sets/`, a ostatním nastaví záložní kód edice. Obrázky se načítají líně.

### 5.4 Server a klient

- **Data osy** jsou statický soubor `public/assets/history.json.gz`. Klient ho rozbalí přes `DecompressionStream` jako `offline.js`. Stránka tak funguje i bez připojení.
- **Vlastnictví** použije stávající `api('sets')`, který už vrací vlastněné karty po edicích. Nový endpoint není potřeba.
- **Hledání Pokémona:** nový `GET api/history/pokemon?q=` v `server/history.mjs` vrátí počty po edicích a ID prvních karet z katalogu. Dotaz využívá index `card_name`.
- **Klient:** nový modul `public/history.js`:
  - `historyView(q)` vrací HTML;
  - `mountHistory(main)` napojí pruh ér, okno podle posunu, IntersectionObserver a spojnice, stejně jako `mountCharts`;
  - `historyAction(k, b)` obsluhuje akce.
- **Úpravy `app.js`:** cesta `history`, položka navigace, `activeKey`, `tabFor` a `skeletonKind`.
- **Úpravy `views.js`:** odkaz „V historii“ v hero edice a odkaz ze štítku rarity v detailu karty.
- **Komponenty.** Nové třídy přijdou do `app.css` jako znovupoužitelné komponenty: `.timeline`, `.tl-year`, `.tl-item` (`.is-set`, `.is-milestone`, `.is-product`), `.tl-spine`, `.era-strip`, `.thread-track` a `.lane-dot`. Tokeny `--era-*` a `--lane-*` přijdou do `tokens.css` pro oba motivy. Popis se doplní do `design/DESIGN-SYSTEM.md`.
- **Data a jazyky.** Data se formátují přes `Intl.DateTimeFormat(state.lang)` podle přesnosti: „18. 6. 2003“ / „Jun 18, 2003“, „červenec 2003“ a značka ≈. Všechny texty rozhraní jdou přes `t(cs, en)`.

## 6. Etapy dodávky

| Etapa | Obsah | Výstup |
|---|---|---|
| **H0 Kurace dat** (hotovo 22. 11. 2026) | Stažení zdrojů. Rozhodnutí sporných dat. `history-curated.json` s 13 érami, 95 milníky a 13 liniemi, `history-jp.json` se 163 vazbami. Texty cs/en a zdroje u všech položek. | [Report H0](HISTORIE-H0.md), kontrola `check-history.mjs` bez chyb |
| **H1 Sestavení** (hotovo 22. 11. 2026) | `build-history.mjs` nad skripty z H0, kontrola odkazů na loga z Edic, 7 testů v `tests/history.test.mjs` | `history.json.gz`, [report H1](HISTORIE-H1.md), `npm test` 57/57 |
| **H2 Základ stránky** (hotovo 22. 11. 2026) | Cesta a navigace, hero s pruhem ér, osa v přiblížení Roky, uzly edic a milníků, detail, filtry, odkazy `focus`, cs/en, telefon, tablet a desktop | Funkční Historie s přepínačem Vše / Edice / Karty / Produkty |
| **H3 Vazby a sbírka** (hotovo) | Pohled Linie, zvýraznění předchůdců a nástupců, spojnice, Moje, balení k edicím, hledání Pokémona | Plná interaktivita |
| **H4 Doladění** (hotovo) | Přiblížení Éry a Detail, animace, křížové odkazy (edice, karta, produkty), offline, ohlášené edice | Hotová v1 |
| **H5 Přejímka** (hotovo, revize textů s uživatelem zbývá) | Prohlížečové zkoušky, přístupnost, výkon, revize textů a dat s uživatelem | [Výsledek H2–H5](#9-výsledek-h2h5), `npm test`, `browser-check.mjs` |

H0 je nejdůležitější etapa. Kvalitu stránky určí přesnost dat a stručné, vlastní texty. Kostra UI z H2 může vznikat souběžně nad provizorním výstupem.

## 7. Přejímka

1. Historie je v navigaci (Katalog) na telefonu, tabletu i desktopu. Odkaz `#history` funguje po prvním načtení i bez připojení.
2. Osa obsahuje dohodnutý rozsah anglických vydání. Každé datum má zdroj a přesnost, sporná data jsou označená a ukazují všechny hodnoty.
3. Všechny katalogové edice jsou napojené. Otevření vede na stránku edice, kompletace a datum souhlasí s Edicemi.
4. Přepínač Vše / Edice / Karty / Produkty / Linie a přiblížení mění obsah bez nového načtení. Stav je v adrese a funguje zpět i vpřed.
5. Každý milník má datum, první edici, text cs/en a alespoň jeden zdroj. U milníků z období katalogu jsou ukázkové karty.
6. Každá linie má alespoň tři uzly. Výběr uzlu zvýrazní předchůdce a nástupce a detail je uvede textem.
7. Moje: počty souhlasí s Edicemi pro hosta i přihlášeného uživatele. Cizí sbírka se nikde nezobrazí.
8. Hledání „Pikachu“ a „Umbreon“ vrátí výskyty v katalogu s počty po edicích.
9. Na šířce 320 px stránka vodorovně nepřetéká, kromě záměrně posuvných prvků. Lze ji ovládat klávesnicí a čtečka obrazovky přečte roky a události jako seznam.
10. Data osy mají nejvýš 60 kB po kompresi. První vykreslení stránky na vývojovém počítači trvá do 300 ms po načtení dat.
11. `npm test` obsahuje `tests/history.test.mjs` (schéma, napojení katalogu, hledání Pokémona, oddělení uživatelů) a `check-history.mjs` projde. `scripts/browser-check.mjs` projde Historii v cs a en, ve světlém i tmavém motivu a na šířkách 320, 768 a 1280 px.

## 8. Rozhodnutí před vývojem

Doporučení schválil uživatel 22. 11. 2026 při zahájení H0. Loga potvrdil po H0 ve znění „Loga jako v Edicích“: Historie používá stejné soubory a stejnou evidenci původu jako přehled edic.

| Otázka | Doporučení |
|---|---|
| Rozsah anglických vydání: 204 se všemi trenérskými sadami a McDonald's, nebo 172 bez nich? | 204, drobná vydání sbalená ve výchozím přiblížení |
| Japonsko v v1 | Japonské originály u EN edic, plná JP dráha později |
| Loga historických edic | Rozhodnuto: stejná loga jako v Edicích (`public/assets/sets/`), u edic bez loga kód edice |
| Hledání Pokémona | Podle čísla druhu v celém katalogu, záložně podle jména |
| Ohlášené edice (Flowing Fists 2027-02-06) | Zobrazit čárkovaně, jen s oficiálním zdrojem |
| Texty | Vlastní, krátké, cs/en, s odkazem na zdroj. Žádné převzaté odstavce z Bulbapedie ani Wikipedie. |
| Sporné datum Black Bolt / White Flare | Opravit na 2025-07-18 v katalogu i v Historii |

## 9. Koordinace práce

- Projekt není v Gitu a souběžně v něm pracuje Codex. Před implementací zkontrolovat čerstvě změněné soubory (`find . -mmin -15`) a běžící procesy.
- Většina práce jde do nových souborů: `public/history.js`, `server/history.mjs`, skripty a data. Zásahy do `app.js`, `views.js`, `app.css`, `tokens.css`, `main.mjs` a `sw.js` mají být malé.
- Před sloučením uložit zálohu do `design/archiv/`.

## 9. Výsledek H2–H5

Stav k 22. listopadu 2026. Stránka Historie je v aplikaci pod `#history`, v navigaci Katalog V1 i V2.

**Nasazení:** Historie je živě od společného vydání `20261122-0506-e7d823a1` (spolu s katalogem en-all, card-fronts a V2 P3, nasadila session „Pokémon fanouškovská aplikace“). Na produkci jsem ověřil:
- `history.js` (V1 i V2), `history.json.gz` (238 uzlů nad katalogem en-all) a `/api/history/pokemon` („Umbreon“: 49 karet ve 30 edicích);
- service workery `shell-10` a `v2-shell-5`;
- průchod Playwrightem na desktopu, telefonu a 320 px, v cs/en a ve světlém i tmavém motivu: 9 pohledů, deep link, detail, Linie, Éry, Pokémon, hledání, klávesnice a odkaz z rarity, bez přetečení a bez chyb v konzoli.

**Co vzniklo:**

| Soubor | Obsah |
|---|---|
| `public/history.js` | Načtení a indexace dat, hero s pruhem ér, osa, pohledy Vše · Edice · Karty · Produkty · Linie, přiblížení Éry · Roky · Detail, detail edice a milníku, filtry, Moje, hledání v osách i podle Pokémona, odkazy `focus`, `era`, `y`, `rarity`, `product`, `thread` |
| `public/app.js` | Cesta `history`, položka navigace, záložka Katalog na telefonu, delegace akcí, formulářů a hledání. Háčky V2 zůstávají beze změny. |
| `public/app.css`, `public/tokens.css` | Komponenty `.history-*`, `.tl-*`, `.era-*`, `.thread-*`, `.hd-*` a tokeny `--era-*`, `--lane-*` pro oba motivy, popsané v design systému |
| `public/views.js`, `public/features.js` | Odkazy z hlavičky edice (datum vydání), ze štítku rarity karty a z typu balení |
| `server/history.mjs`, `server/main.mjs` | `GET /api/history/pokemon?q=`: celá slova jména karty, skupiny po edicích, první karta |
| `public/sw.js`, `public-v2/sw.js` | `history.js` a `history.json.gz` v offline cache (`pokelandia-shell-10`, `pokelandia-v2-shell-5`) |
| `data/release-dates.json`, `scripts/build-catalog.cjs`, `server/seed.mjs` | 21 ověřených dat vydání. Uplatňuje je sestavení katalogu i start serveru, takže Edice a Historie ukazují stejný den. |
| `tests/history.test.mjs`, `tests/history-pokemon.test.mjs`, `scripts/browser-check.mjs` | 9 testů dat a hledání a průchod Historií v prohlížeči na desktopu, telefonu, tabletu a 320 px |

**Rozdíly proti plánu:**

- Spojnice mezi sloupci na desktopu nevznikly jako SVG křivky. Výběr uzlu zvýrazní předchůdce a nástupce na ose (`.is-linked`), detail je vypíše textem a pohled Linie ukazuje celé řetězy se šipkami. Křivky přes celou osu by byly při 300 uzlech nečitelné.
- Seznam balení se do dat osy nekopíruje, osa nese počty podle typu a detail vede do Produktů.
- Japonské originály jsou v detailu edice a volitelně (filtr) na kartách osy. Samostatná japonská dráha zůstává na později.
- Pokémona hledá server podle celých slov jména karty, ne podle `dexId`. Mapování druhů pokrývá jen původní katalog (8 819 karet), hledání podle jména funguje pro všech 21 tisíc.
- Na ose je 238 vydání. Katalogová session doplnila 32 edic z TCG Collector (energie, World Championship Decks a další), aby každá katalogová edice měla uzel.

**Přejímka (oddíl 7):**

1. Navigace: splněno. Offline: `history.js` a data jsou v obou service workerech, offline průchod ověřený nebyl.
2. Data a zdroje: splněno. Každé vydání má datum, přesnost, stav a zdroj, sporná mají ≈ a všechny hodnoty.
3. Napojení katalogu: splněno, 238 uzlů pokrývá všechny katalogové edice kromě `miscp`, které je výslovně mimo osu. Data vydání se po `release-dates.json` liší jen u 3 sporných edic a 2 edic s přesností na měsíc.
4. Přepínače a stav v adrese: splněno. Fokus uzlu se mění přes `replaceState`, ostatní volby jsou v adrese.
5. Milníky: splněno. 95 milníků s texty cs/en a zdroji, 39 s ukázkovými kartami.
6. Linie a zvýraznění: splněno, 13 linií, každá alespoň 3 kroky.
7. Moje: splněno. Kroužky a ztlumení podle `api('sets')` pro hosta i přihlášeného, cizí sbírka se nečte.
8. Hledání Pokémona: splněno. „Umbreon“ vrátí 49 karet ve 30 edicích, poprvé Neo Discovery (2001).
9. Šířka 320 px a klávesnice: osa je seznam `<ol>` s `<time>`, každý uzel je tlačítko a 320 px kontroluje `browser-check.mjs`.
10. Výkon: data mají 43 kB po kompresi (limit 60 kB). Načítají se jednou za relaci a dál se drží v paměti.
11. Testy: `npm test` 62/62, z toho 9 testů Historie.
    - **Samostatný průchod Historií v Playwrightu prošel** na desktopu, telefonu, tabletu a 320 px, vždy v cs/en a ve světlém i tmavém motivu. Kontroloval 9 pohledů, deep link, detail, Linie, Éry, Pokémona, hledání, klávesnici a odkaz z rarity, bez přetečení a bez chyb v konzoli.
    - **Celý `browser-check.mjs` s doplněnými kroky Historie zatím neprošel.** Zastavil se dřív, na kroku „K přiřazení“ (přiřazení tisku Reverse), který s Historií nesouvisí. V prvním běhu tento krok prošel a skript spadl až na kameře bez `PLAYWRIGHT_CHANNEL=chromium`. Krok je potřeba prověřit po dokončení změn katalogu.

**Zbývá s uživatelem:** projít texty milníků a ér a potvrdit regionální volbu u Detective Pikachu (evropské datum).
