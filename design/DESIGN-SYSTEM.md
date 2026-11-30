# Pokelandia · design systém

Rozhraní působí jako sběratelská aplikace: tmavé „noční“ plochy s jemným holografickým leskem pro emoce (hero, skener, přihlášení) a čisté, klidné plochy pro práci se sbírkou. Akcentem je fialovo-magentový přechod podle **Master Ballu**. Holo přechod je vyhrazený vzácným kartám.

Zdroj pravdy jsou soubory [tokens.css](../public/tokens.css) (tokeny) a [app.css](../public/app.css) (komponenty a obrazovky). HTML komponent skládají pomocné funkce v [ui.js](../public/ui.js). Nová obrazovka by neměla potřebovat vlastní CSS. Pokud ho potřebuje, nejdřív zvažte novou komponentu.

## Principy

1. **Karta je hrdina.** Obrázek karty má vždy poměr 63 : 88, zaoblené rohy a nikdy se neořezává jinak. Text kolem je stručný.
2. **Jedna akce na řádek.** Toolbar má jeden řádek: hledání · edice · filtry · řazení. Série a edice mají vlastní výběr se symboly, ostatní filtry (zobrazení, album, varianta, rarita) se otevírají v sheetu. Aktivní filtry jsou odstranitelné „pilulky“, které se nezalamují (vodorovný posun).
3. **Méně textu.** Žádné popisky, které opakují nadpis. Vysvětlení patří do prázdných stavů a do drobného písma (`.fineprint`) jen tam, kde jde o data, ceny nebo pravděpodobnosti.
4. **Stejné rozměry.** Každé tlačítko, pole a výběr má jednu z výšek 36 / 44 / 52 px. Dotykové cíle mají minimálně 36 px, hlavní akce 44 px.
5. **Pohyb s účelem.** Animace potvrzuje akci (počítadlo „poskočí“, toast vyjede, sheet vyjede zespodu) nebo vede pozornost (lesk na dlaždici, skenovací linka). Respektuje `prefers-reduced-motion`.

## Tokeny

### Barvy

| Role | Token | Světlý | Tmavý |
|---|---|---|---|
| Plátno | `--bg` | `#F5F4FA` | `#0C0A16` |
| Panel | `--surface` | `#FFFFFF` | `#15121F` |
| Výplň / jemná plocha | `--surface-2` / `--surface-3` | `#F3F1F9` / `#E9E6F3` | `#1C1829` / `#262037` |
| Ohraničení | `--border` / `--border-strong` | `#E5E1EF` / `#D2CCE2` | `#2A253B` / `#3C3552` |
| Text | `--text` / `--text-2` / `--text-3` | `#16122A` / `#565169` / `#858097` | `#F3F1F9` / `#B2ACC5` / `#7E7894` |
| Akcent | `--accent` / `--accent-soft` / `--accent-text` | `#7C3AED` / `#F1EAFE` / `#6A2BD4` | `#9F6BFF` / 16 % / `#C7A8FF` |
| Stav | `--success` · `--warning` · `--danger` (+ `-soft`) | zelená · jantarová · červená | světlejší varianty |

Přechody: `--grad` (hlavní akce, aktivní indikátory, počty kusů), `--holo` (jen rarity „secret“ a zlaté pořadí), `--night` (tmavé hero plochy, stejné v obou motivech).

Rarity mají vlastní tečku (`--tier-common`, `--tier-rare`, `--tier-ultra`, `--tier-promo`, `--tier-secret`). Funkce `tier(rarity)` určí úroveň. Dlaždice „ultra“ má fialový okraj, „secret“ holografický.

Éry a dráhy Historie mají vlastní barvy, jen pro proužky, tečky a čipy, nikdy pro text. Třináct ér má tokeny `--era-jp96` až `--era-me` s jiným odstínem pro každou éru. Dráhy milníků mají `--lane-mechanic`, `--lane-rarity`, `--lane-print`, `--lane-product`, `--lane-rule`, `--lane-format` a `--lane-company`. Tmavý motiv má světlejší varianty. Prvek s atributem `data-lane` dostane `--lane-c` automaticky.

Motiv: systémový, nebo uložený volbou uživatele (`localStorage poke-theme`, atribut `data-theme` na `<html>`). Skript `theme.js` ho nastaví ještě před vykreslením.

### Typografie

Jedno písmo, **DM Sans** (variabilní, lokálně, podporuje češtinu). Čísla používají tabulkové číslice.

| Token | Velikost | Použití |
|---|---|---|
| `--fs-3xl` | 30–44 px, váha 850 | hero, detail karty |
| `--fs-2xl` | 24–30 px, váha 850 | nadpis stránky `h1` |
| `--fs-xl` | 20 px | hodnoty statistik |
| `--fs-lg` | 17 px, váha 750 | nadpis sekce `h2` |
| `--fs-md` | 15 px | text, tlačítka |
| `--fs-sm` | 13 px | metadata, řádky seznamu |
| `--fs-xs` / `--fs-2xs` | 12 / 11 px | štítky, eyebrow (verzálky, +0,07 em) |

Formulářová pole mají 16 px, aby iOS nezvětšoval stránku.

### Rozestupy, rohy, stíny, pohyb

- Rozestupy na mřížce 4 px: `--s-1` (4) … `--s-16` (64). Okraj stránky `--gutter` 16 / 24 / 32 px.
- Rohy: `--r-sm` 10 · tlačítka 12 · `--r-md` 14 · `--r-lg` 20 (panely) · `--r-xl` 28 (hero) · `--r-pill`.
- Elevace: `--e-1` panely · `--e-2` hover dlaždice · `--e-3` sheet a toast · `--glow` primární tlačítko.
- Sklo: `--glass` (lišty) · `--glass-strong` (sheet, zásuvka, přepínač sbírek) · `--glass-line` · `--glass-edge` · `--glass-blur` · `--glass-shadow`. Jen na vrstvách, které plavou nad posouvaným obsahem: horní lišta, filtrační lišta, spodní lišta, sheet, toast. Panely s obsahem zůstávají plné. Sklo se tónuje barvou `--accent` aktivní sbírky. Bez podpory rozostření nebo při nastavení Snížit průhlednost je sklo plná barva `--surface`.
- Pohyb: `--dur-1` 140 ms (stisk) · `--dur-2` 240 ms (stav) · `--dur-3` 420 ms (vstup). Křivky `--ease`, `--spring` (pružný doskok).

## Hlas a texty

- **Tykání.** Aplikace uživateli tyká („Přidej kartu", „Máš ji"). Množné číslo jen tam, kde věta mluví ke dvěma lidem najednou (obě strany výměny).
- **Jedna věta místo odstavce.** Pod nadpisem stránky nesmí být úvodní odstavec. Co se na obrazovce dá dělat, říká rada (viz Komponenty): jedna až dvě krátké věty, bez žargonu, v druhé osobě.
- **Čísla a data** patří do podnadpisu (`sub`), vysvětlení do rady (`hint`). Jedno číslo se na obrazovce neopakuje.
- **Čeština v ovládání.** Anglický zůstává jen zavedený název (Wishlist, Pokédex, Radar, grading).
- **Jedna měna v seznamech.** Dlaždice karet a žebříčky ukazují cenu v jedné měně (Kč česky, USD anglicky) přes `approx(částka, měna)`; přepočtená částka má „≈" a původní je v titulku. Původní měnu a zdroj ukazuje detail karty.

## Pohyb mezi obrazovkami

| Navigace | Přechod | Trvání |
|---|---|---|
| Seznam → detail (karta, edice, cíl, výměna…) | nová obrazovka přijede zprava, stará odjede vlevo | 130 ms ven, 240 ms dovnitř |
| Zpět z detailu | zrcadlově | stejné |
| Přepnutí sekce (lišta, panel, hledání) | prolnutí | stejné |
| Filtr, řazení, záložka na téže obrazovce | bez přechodu stránky, dlaždice se dokreslí | — |
| Krok zpět nebo vpřed | obrazovka se vrátí na pozici, kde byla opuštěna | — |

Posun je 28 px na telefonu a 14 px od 768 px. Lišty a postranní panel se nehýbou. S `prefers-reduced-motion` a v prohlížeči bez View Transitions se obsah vymění okamžitě. Detailní routy vyjmenovává `DETAIL` v `app.js`.

## Rozvržení a navigace

| Šířka | Navigace |
|---|---|
| < 768 px (telefon) | Horní lišta (logo · hledání · profil) a spodní tab bar jako plovoucí skleněná pilulka s odstupem od okrajů: Přehled · Katalog · **Sken** (plovoucí tlačítko) · Sbírka · Menu. Menu otevře zásuvku se vším ostatním. |
| 768–1099 px (tablet) | Ikonový rail 76 px. Tlačítko pod logem ho rozbalí přes obsah. |
| ≥ 1100 px (desktop) | Postranní panel 256 px se skupinami Sbírka · Katalog (Edice · Karty · Historie · Skener) · Trh a komunita · Nástroje. Lze ho sbalit do railu (volba se pamatuje). Nadpis skupiny skupinu sbalí; sbalená skupina dál ukazuje aktuální stránku. |

Na telefonu má každá obrazovka aktivní záložku: stránky skupiny Sbírka zvýrazní Sbírku, stránky Katalogu Katalog, ostatní Menu.

Od 1100 px mají stránky s nastavením a krátkými seznamy obsah nejvýš 920 px široký (Profil, Historie změn, Padělky, Hledání ve všech jazycích, Neotevřená balení).


Hledání je globální paleta (klik na lištu, `/` nebo `⌘K`). Živé výsledky ukazují edici, číslo a náhled, takže stejnojmenné karty jsou rozlišitelné. Dotaz „Pikachu 160“ nebo „199/165“ hledá i podle čísla.

## Komponenty

| Komponenta | Třída / helper | Varianty a pravidla |
|---|---|---|
| Tlačítko | `.btn` + `.btn-primary` · `-secondary` · `-soft` · `-ghost` · `-danger` · `-glass` · `-white` | Velikosti `.btn-sm` 36, výchozí 44, `.btn-lg` 52. Na obrazovce je nejvýš jedno primární tlačítko pro aktuální úkol. Obsah `label(icon, text)`. |
| Ikonové tlačítko | `.icon-btn` (`.sm`, `.outlined`), `iconAction()` | Vždy `aria-label` a `title`. Odznak `.count`. |
| Pole | `.input`, `select()`, `field()` | Popisek nad polem, nápověda `.field-hint`, chyba `.form-error` (role alert). |
| Výběr ze seznamu | `pickSheet()` v `picker.js`, `select()` | Systémová nabídka se nepoužívá. Každý `<select>` otevře výběrový list: na telefonu zdola, na širší obrazovce pod svým prvkem. Od 13 voleb má hledání. Vlastní seznam (řazení, rychlý filtr) volá `pickSheet({ title, options, value, anchor, pick })`. Výjimka jen s `data-native`. |
| Filtrační lišta výpisu | `catalogueControls()` → `.filter-bar`, `.filter-chip` | Jeden řádek pod záhlavím: hledání, štítek řazení (ukazuje aktuální hodnotu), Edice, rychlé filtry, „Filtry“ s počtem. Aktivní štítek ukazuje hodnotu a má vlastní křížek. Lišta drží pod horní lištou při posunu. Krátké seznamy v listu „Filtry“ jsou štítky `.choice`, dlouhé výběrový list; tlačítko dole ukazuje počet výsledků. |
| Hledání | `.searchbox` | Ikona vlevo, typ `search`, `enterkeyhint`. |
| Přepínač | `toggle()` → `.switch` | Okamžitě ukládá, bez tlačítka Uložit. |
| Volba | `.choice-group` > `.choice` | Výběr tisku a typu nabídky; nahrazuje rozbalovací seznam, když je možností málo. |
| Segment | `segmented()` | Přepínání pohledů (Vlastním / Chybí, Karty / Tisky …). Volitelný počet. Vodorovně posuvný. |
| Pilulky | `.pill-link` (`.is-active`, `.removable`), `.chip`, `.mini-chip` | Řada se nezalamuje: `.chip-scroll`. |
| Panel a řádek | `.panel`, `section()`, `.row` (`.row-main`, `.row-title`, `.row-sub`, `.row-end`, `.row-thumb`, `.row-icon`) | Seznamy, nastavení, výsledky hledání. |
| Dlaždice karty | `cardTile(card, { quick, pull, dim, missing, album, index })` | Kód · číslo, vlastněné tisky x/y, název (2 řádky), cena. Vlastněná má odznak kusů. `quick` přidá „+“ pro rychlé přidání. `pull` (režim „V kolekci“) přidá pod něj balíček „Vylosoval jsem“. `dim` ztlumí nevlastněné v edici. |
| Dlaždice edice | `.set-tile` | Logo, symbol + název, kód · rok · počet, pruh a kroužek kompletace. |
| Symbol edice | `setSymbol(setNeboId, size)` → `.set-sym` | Vždy vedle názvu edice (seznamy, filtry, paleta ⌘K, nadpisy skupin, pilulka filtru). Zdroj `data/set-symbols.json`. Kde symbol chybí, zástupná ikona edice. V tmavém motivu dostane symbol tenký světlý obrys (`--sym-filter`). |
| Zástupný obrázek | `placeholder('card' \| 'set' \| 'product')` → `.art-missing` | Jednotná plocha s ikonou podle typu položky (karta · vrstvy · krabice). Stejně se nahradí i obrázek, který se nenačte. |
| Výběr edic | `openSetPicker()` → `.set-picker`, `.set-pick` | Sheet s hledáním, sériemi (pilulky) a edicemi po sériích od nejnovější. Ve sbírce nahoře jen vlastní edice s počtem x/y, ostatní pod oddělovačem ve sbalené části. Otevírá ho tlačítko Edice v toolbaru (na telefonu jen ikona nebo symbol vybrané edice). |
| Skupiny v mřížce | `.grid-group` (`.grid-group-head`) | Seznam řazený podle vydání má nadpis u každé edice (symbol, název, kód · rok, x/y). Sbírka navíc řadí podle série (eyebrow). |
| Postup | `ring(part, total, size)`, `bar()` | Kroužek používá globální přechod `#g-accent` a při načtení se dokreslí. |
| Statistika | `stat()`, `.glass-stat` (na tmavé ploše), `.miss-card` | Hodnota velká a tabulková, popisek malý. |
| Sheet / dialog | `modal(html, { title })` | Na telefonu spodní sheet s úchytem, od 640 px modální okno. Patička `.sheet-foot` drží hlavní akci. Potvrzení přes `ask()`. |
| Toast | `toast(text, { action, tone })` | Vyjede shora pod horní lištou (nikdy nepřekryje tab bar), zmizí po 2 s, s akcí (typicky **Vrátit**) po 2,8 s. Dokud na něm leží prst nebo kurzor, čeká. |
| Oslava | `celebrate(tier, el, energyType)` → `.cele-*`, `.cele-canvas` | Po identifikaci karty ve skeneru. Rarita volí animaci: common „Jiskra“ (vlna a jiskry), rare „Konfety“ + odznak Vzácná!, promo „Razítko“ PROMO, ultra „Holo vlna“ (paprsky, holo přejezd, konfety) + Ultra vzácná!, secret „Ohňostroj“ (záblesk, duhové výbuchy, zlatý déšť) + Jackpot!. Barvy podle energetického typu Pokémona (oheň, voda, tráva…), jinak Master Ball. 0,75–1,9 s, s `prefers-reduced-motion` bez částic. |
| Prázdný stav | `empty(title, detail, cta, icon)` | Vždy nabídne další krok. |
| Načítání | `skeleton('grid' \| 'blocks')` | Zobrazí se až po 140 ms. |
| Graf | `chartBlock(spec)` + `mountCharts()` v [chart.js](../public/chart.js) | Čára a plocha v SVG podle skutečné šířky, mřížka a popisky ztlumené, nitkový kříž s tooltipem, přepínač období 1M · 3M · 1R · Vše, legenda od dvou řad. Řady `--series-1` (plná) a `--series-2` (čárkovaná) jsou ověřené pro barvoslepé zvlášť pro světlý i tmavý motiv. Druhá řada má i čárkování, takže se nerozlišuje jen barvou. |
| Stránka | `pageHead({ title, sub, actions, back, hint })`, `pager()` | Zpět vlevo nad nadpisem, akce vpravo. `sub` nese čísla a stav, `hint` radu. |
| Rada | `pageHead({ hint: [klíč, věta] })` nebo `tip(klíč, věta)` → `.tip` | Jedna věta pro prvo-uživatele pod nadpisem. Křížek ji zavře natrvalo, toast nabídne „Skrýt všechny", přepínač je v Profilu → Rady pro začátek. Každá obrazovka má nejvýš jednu. |
| Časová osa | `.tl` > `.tl-era`, `.tl-block` (`.tl-year`, `.tl-items` > `.tl-item`) | Telefon a tablet: jeden chronologický sloupec s osou vlevo. Desktop: edice vlevo, milníky vpravo, rok na ose uprostřed (`data-col`, `grid-auto-flow: dense`). `.is-single` pro pohledy jen s jednou dráhou. Položka je jedno tlačítko `.tl-card`, které otevře detail. Stavy `.is-selected`, `.is-linked`, `.is-pulse`, `.is-dim`, `.kind-announced` (čárkovaně). |
| Pruh ér | `.era-strip` (`.era-bar` > `.era-seg`, `.era-ticks`, `.era-marks`, `.era-window`) | Na noční ploše. Délka úseku odpovídá trvání éry, svislé značky jsou vydání, tečky milníky. Okno ukazuje roky na obrazovce. Tažením se přechází v čase, klepnutím na éru se skočí na její začátek. |
| Karta éry, linie | `.era-card`, `.thread` (`.thread-axis`, `.thread-track` > `.thread-node`) | Linie se posouvá vodorovně, mezi kroky je šipka se vztahem (nahrazuje, návrat, dotisk, výročí, navazuje). |
| Detail v historii | `.history-detail` (`.hd-head`, `.hd-section`, `.hd-cards`, `.hd-thread`) | Používá `modal()`. Patička drží „Na ose“ a jedinou primární akci „Otevřít edici“. |

## Hlavní scénáře

1. **Přístup.** První spuštění otevře přihlášení. Přepínač Přihlášení / Registrace má posuvný indikátor. „Pokračovat bez účtu“ vytvoří soukromou sbírku hosta, registrace ji převezme.
2. **Hledání → tisk → sbírka.** Paleta → detail karty → u konkrétního tisku „+“ (album se vybírá nad seznamem tisků) → toast s Vrátit. Počty, souhrn vlastnictví i Missing se hned přepočítají.
3. **Kompletace edice.** Edice → hero se stavem (mám / chybí karet / zbývá tisků) → přepínač Vše · V kolekci · Chybí v kolekci → nevlastněné karty jsou ztlumené → „+“ na dlaždici otevře sheet s tisky. V režimu V kolekci (a u každého tisku v detailu) přidá balíček „Vylosoval jsem“ kus s původem `pack`, toast nabídne Vrátit.
4. **Sbírka.** Nízká hlavička (název, kusy · karty · edice, Alba, Přidat) a jeden řádek ovládání. Karty jsou řazené podle sérií a edic od nejnovějších, s nadpisem u každé edice. Edice bez jediné karty jsou dole pod oddělovačem ve sbalené části. Katalogové prvky (Chybí ve sbírce, album, varianta, rarita) jsou ve filtrech.
5. **Sken.** Sken (tab bar) → kamera, galerie nebo ruční hledání → výsledek: vaše fotka velká (katalogová karta vedle pro porovnání), název, edice se symbolem, rarita, stav „Máš ji · n×“ / „Zatím ji nemáš“ a cena, krátká oslava podle rarity → volba tisku, album a počet → **Přidat do sbírky** (zůstává na kartě s novým počtem, toast s Vrátit). Ostatní kandidáti jsou dole ve sbalených **Dalších návrzích** (odkaz „Není to ona?“). Nejistá, ale pravděpodobná shoda se otevře jako „Nejspíš tahle karta“. Bez jasného favorita zůstává výběr ze seznamu. Z téže obrazovky jde kartu dát do wishlistu, Radaru nebo výměn, případně otevřít detail.
6. **Missing.** Karty · Tisky · Rozpracované · Kompletní. U chybějícího tisku vede štítek na doklad jeho zařazení.

## Přístupnost

- Kontrast textu min. 4,5 : 1 v obou motivech. Stav nikdy jen barvou (tečka + text, ikona + text).
- Fokus: `--focus-ring` na všech interaktivních prvcích.
- Dialogy jsou nativní `<dialog>` (zachycení fokusu, Esc). Zásuvka se zavírá Esc a kliknutím mimo.
- Ikony mají `aria-hidden`, tlačítka bez textu mají `aria-label`.
- Pohyb se vypíná přes `prefers-reduced-motion`.

## Co dělat a co ne

| Ano | Ne |
|---|---|
| Použít existující helper a třídu | Psát vlastní barvy, velikosti nebo stíny přímo do stránky |
| Jedna primární akce na obrazovce | Více gradientových tlačítek vedle sebe |
| Krátké nadpisy, čísla s jednotkou | Úvodní odstavce, které opakují nadpis |
| Filtry v sheetu, aktivní jako pilulky | Formulář s filtry přes několik řádků |
| `cardsWord(n)` / `plural()` pro české tvary | „1 karet“ |
| Rada přes `hint` v `pageHead` | Úvodní odstavec pod nadpisem |
| Tykání | „Vyberte“, „vaše sbírka“ |
