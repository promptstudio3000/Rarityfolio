# Pokelandia

Česko-anglická webová aplikace pro sběratele Pokémon TCG. Základní jednotkou sbírky je fyzický kus konkrétního anglického tisku. Vlastnictví, alba, poznámky, certifikáty a sledované ceny patří přihlášenému sběrateli. Nový návštěvník dostane prázdnou soukromou sbírku. Registrací ji převede na účet.

## Spuštění

V této složce spusťte následující příkaz s Node.js 24 nebo novějším.

```sh
npm start
```

Otevřete [Pokelandii na tomto počítači](http://127.0.0.1:4173). Aplikace používá standardní knihovny Node.js a vestavěnou SQLite. Při prvním spuštění sama založí databázi a nahraje přibalený katalog. Další spuštění používají stejnou databázi v `runtime/pokelandia.sqlite`. Server ukončíte pomocí Ctrl+C.

### První karta

1. První spuštění otevře přihlášení. Zvolte **Registrace**, nebo **Pokračovat bez účtu**. Sbírka hosta se při pozdější registraci převede na účet.
2. Klikněte na hledání v horní liště (nebo stiskněte `/`) a napište **Sordward 135**. Otevřete *Sordward & Shielbert* z Battle Styles.
3. Nad seznamem tisků vyberte album a u tisku **Reverse** stiskněte **+**. Toast nabídne **Vrátit**. Karta se objeví v *Moje sbírka*. V *Chybějící → Tisky* zůstane její doložený tisk **Normal**, pokud ho ještě nemáte.
4. Jazyk a motiv (systémový, světlý, tmavý) změníte v **Profilu**. Zveřejnění profilu pro výměny se zapíná samostatně.

Rozhraní se řídí [design systémem](design/DESIGN-SYSTEM.md). Tokeny jsou v `public/tokens.css`, komponenty v `public/app.css` a `public/ui.js`.

### Telefon, tablet a instalace

Pro stejný účet na více zařízeních musí všechna zařízení otevřít stejný server. Výchozí adresa je přístupná na počítači, na kterém aplikace běží. Pro společný provoz použijte vlastní HTTPS adresu a reverzní proxy. Volba domény a hostingu zůstává na provozovateli. Nastavení prostředí podporuje `HOST`, `PORT`, `POKELANDIA_DB` a `POKELANDIA_HTTPS=1` pro zabezpečené cookies za HTTPS.

Aplikaci lze v podporovaném prohlížeči přidat na plochu. Po prvním načtení se uloží i veřejný textový seznam karet a tisků pro hledání bez připojení. Pro změnu sbírky, výměnu nebo přihlášení je potřeba spojení se serverem. Skener zpracuje fotografii přímo v prohlížeči pomocí místních souborů Tesseract: zvlášť přečte číslo s velikostí edice (např. 148/193) a jméno. Na server k dohledání odešle jen přečtený text. Kartu určí číslo, velikost edice a kód edice, jméno ji potvrdí. Když si tím skener není jistý, pošle server fotku přihlášeného člena do Ollama Cloud (`OLLAMA_API_KEY` v `/etc/pokelandia/secrets.env`, model `OLLAMA_VISION_MODEL`, výchozí `gemma4:31b`; `POKELANDIA_SCAN_AI=off` AI vypne). U karty určené v prohlížeči AI jen navrhne tisk podle povrchu a razítek. Fotka se se souhlasem uloží ke kusu ve sbírce (V2 `copy_photos`) i s původem, např. „z balíčku“. Sběratel před zápisem vždy potvrdí kartu, tisk, album a počet. Po vyfocení zůstane kamera dvě minuty pozastavená, takže další karta se nemusí znovu povolovat. Návrh a prompty popisuje `design/SKENER-AI.md`.

## Katalog, ceny a moduly

Přehled edic, detail karty, výběr variant i výpočet Missing používají stejná ID karet a tisků. Dvě kopie stejného tisku zvyšují počet kusů. Počet různých karet a tisků zůstává stejný. U obou procent dokončení se počítají unikátní položky ve zvoleném rozsahu. Tisky čekající na ověření se do počtu dostupných tisků započítají až po schválení. *Kompletní* v aplikaci znamená vlastnictví všech **doložených** tisků dané karty.

Skutečná data, jejich rozsah a omezení jsou popsány v [přehledu zdrojů](ZDROJE.md). Ceny uchovávají měnu, čas pozorování a zdroj. Částky z různých měn se sčítají odděleně. U cen starších než 30 dní se objeví datum a označení stáří. Radar porovnává sledovanou položku s cenou ve stejné měně při zahájení sledování.

*Produkty* uvádějí doložený obsah balení, ceny a zdroj. Pack Advisor porovná rozsah balení s chybějícími kartami uživatele. Pro výběr karet z Phantasmal Flames zobrazí odhad podle velikosti balení a zveřejněného vzorku. Předpoklady, datum a zdroj jsou u výsledku. Při neúplné znalosti pravděpodobností nebo cen ukáže dostupnou část výpočtu.

*Výměny* podporují nabídky, hledané tisky, vyhledání veřejných profilů, návrhy a historii. Přijetí návrhu převede kusy v jedné databázové transakci. Certifikované kusy se uvolní k výměně až po odpojení certifikátu. *Grading a inventář* ukládá společnost, známku, certifikát a volitelnou soukromou fotografii. Export JSON obsahuje alba, kusy, poznámky, certifikáty, přiložené fotografie, dostupná cenová pozorování a datum ocenění.

*Historie* ukazuje 30 let Pokémon TCG na jedné ose: 238 anglických vydání ve 13 érách, 95 milníků mechanik, rarit, balení a pravidel a 13 linií toho, co na co navazovalo. Vlastní sbírku zvýrazní přepínač **Moje** a hledání najde, kde všude se objevil zvolený Pokémon. Odkazy na Historii jsou i v hlavičce edice, ve štítku rarity karty a v typu balení. Data osy sestavuje `node scripts/build-history.mjs` z ručně spravovaného `data/history-curated.json` a snímku TCGdex. Postup, zdroje a sporná data popisují [plán](HISTORIE-plan.md), [podklady](HISTORIE-podklady.md) a reporty [H0](HISTORIE-H0.md) a [H1](HISTORIE-H1.md). Ověřená data vydání z Historie (`data/release-dates.json`) přebírají i Edice.

```sh
node scripts/history-sources.mjs 2026-11-22   # nové stažení zdrojů, jen při aktualizaci
node scripts/history-dates.mjs 2026-11-22     # porovnání dat vydání
node scripts/history-jp.mjs 2026-11-22        # japonské originály
node scripts/build-history.mjs                # kontrola a sestavení osy
```

*Historie změn* (Sbírka → Historie změn, tlačítko v hlavičce *Moje sbírka*) zapisuje každou úpravu sbírky: počty kusů, alba, detaily a fotky kusů, poznámky, certifikáty, zapečetěné produkty, japonské karty, cíle, wishlist a nabídky k výměně. Každý krok jde vrátit a vrácení zase obnovit. Toasty po přidání a odebrání kusu, odebrání tisku a smazání alba nabízejí **Vrátit** a ⌘Z / Ctrl+Z vrátí poslední úpravu za poslední dvě hodiny. Když stejné karty později změnil jiný krok, aplikace nabídne vrátit i ten. Změny provedené mimo historii (skripty, starší release) se nikdy nepřepíšou a výměny nejde vrátit jednostranně. Server zapisuje změny triggery jen na vlastním spojení (`server/journal.mjs`, tabulky `journal_actions` a `journal_rows`, bez změny verze schématu) a drží je 365 dní. Nová tabulka s daty sběratele patří do `TABLES` v tomto souboru.

## Hodnota sbírky a historie cen

Hero na Přehledu ukazuje **hodnotu sbírky**. Každý vlastněný tisk se oceňuje nejnovější tržní cenou TCGplayer v USD, případně přepočtenou referencí Cardmarket. Pro češtinu se částka přepočítá kurzem ČNB. Proklik vede na stránku s grafem. Plná křivka ukazuje dnešní sbírku oceněnou cenami z jednotlivých dní, čárkovaná křivka skutečnou hodnotu uloženou denně od založení účtu (`portfolio_snapshots`). Kroužek vedle hodnoty je **kompletace katalogu**, tedy podíl karet katalogu, od kterých vlastníte aspoň jeden tisk.

Detail karty má v záložce Ceny graf vývoje ceny vybraného tisku. Historie (`price_history`) ukládá bod jen při změně ceny aspoň o 1 %. Zpětně ji naplní archiv TCGCSV (od 8. 2. 2024):

```sh
node scripts/backfill-price-history.mjs --daily 100000 --every 1 --from 2024-02-08
```

Skript stahuje archivy po jednom do `runtime/tcgcsv-archive`, rozbaluje je přes `bsdtar` paralelně a vytvoří `data/price-history.json.gz`. Server soubor po startu načte po dávkách (jednou pro každou verzi). V produkci (`NODE_ENV=production`) server každých 6 hodin načte nové denní ceny z TCGCSV, doplní historii, přidá změněné aktuální ceny, prořeže starší nahrazené záznamy v `prices` a uloží denní snímky hodnoty sbírek.

## Provozní příkazy

```sh
npm test
node scripts/benchmark.mjs
npm run backup
node scripts/manage.mjs restore-copy cesta/k/zaloze.sqlite nove-misto/obnovena.sqlite
```

Záloha používá databázové rozhraní pro konzistentní snímek i za běhu. Obnova zapisuje do nové cesty. Před použitím obnovené databáze nastavte `POKELANDIA_DB` na její cestu. Adresář `runtime` obsahuje soukromá data včetně záloh.

Po registraci vlastního účtu mu lze na počítači se serverem přidělit správu katalogu.

```sh
node scripts/manage.mjs grant-admin JmenoSberatele
node scripts/manage.mjs add-set soubor-edic.json
node scripts/manage.mjs import moje-davka radky.json
node scripts/manage.mjs import-url moje-davka https://vlastni-zdroj.example/radky.json
node scripts/manage.mjs review
node scripts/manage.mjs review ID_PRIPADU OVERENE_ID_TISKU
node scripts/manage.mjs price cenova-pozorovani.json
node scripts/refresh-market.mjs
node scripts/sync-tcgcsv.mjs
node scripts/manage.mjs seed
```

Správce může z webové administrace nahrát dávku JSON, číst výsledky běhů a vyřešit spornou položku. Každý řádek obsahuje stabilní identitu ve zdroji. Vstupem je pole řádků ve tvaru uvedeném níže. Zástupné hodnoty nahraďte skutečným katalogovým ID a odkazem na doklad.

```json
[
  {"kind":"card","id":"set-001","set_id":"set","number":"001","name":"English name","source":"https://example.org/card"},
  {"kind":"printing","id":"set-001:reverse","card_id":"set-001","variant":"Reverse","edition":"","lang":"en","source":"https://example.org/card"}
]
```

Edice musí existovat před importem karty. Zdrojový identifikátor běhu má při opakování zůstat stejný. Pole `source_key` lze vyplnit odlišně od `id`, pokud zdroj používá jiné klíče. Volitelná pole karty jsou `type`, `rarity` a `image`. Schválené pravidlo lze přidat přes `rule soubor.json` s poli `id`, `version`, `set_id`, `card_id`, `variant`, `source`. Novou revizi založte pod novým ID. Po potvrzení správce import stejného tisku s novým `rule_id` aktualizuje důkaz a zachová vlastnictví. Změna samotné identity vytvoří případ k ruční kontrole.

Každé cenové pozorování obsahuje právě jedno z polí `printing_id` a `product_id`, dále `amount`, `currency`, `observed`, `source` a volitelně `seller`. Tlačítko **Ověřit ceny u zdroje** na detailu karty načte dostupné ceny z TCGdex. Po úspěchu se další dotaz na stejnou kartu může opakovat za šest hodin. Příkaz pro hromadnou aktualizaci přijímá i seznam ID karet. Denní hromadný přehled TCGCSV se synchronizuje samostatným příkazem. Každý běh kontroluje datum snímku a načítá pouze dosud nezpracované skupiny. Výpadek zdroje zachová dříve získaná pozorování.

### Zkoušky rozhraní

`scripts/browser-check.mjs` spustí izolovanou testovací databázi a projde aplikaci na desktopu, telefonu a tabletu v češtině i angličtině, včetně přetečení na šířce 320 px. Potřebuje Playwright s Chromium. Umístění nainstalovaného Playwright lze zadat přes `PLAYWRIGHT_MODULE` (stačí i `playwright-core`), vlastní Chromium přes `CHROME_BIN`, cílový adresář snímků přes `POKELANDIA_SCREENSHOTS` a vstupní obrázek k OCR přes `POKELANDIA_OCR_IMAGE`. Novější Playwright potřebuje pro test kamery `PLAYWRIGHT_CHANNEL=chromium`, protože jeho výchozí „headless shell“ nemá přístup k médiím.

## Veřejný provoz

Aplikace má vlastní adresu [pokelandia.promptstudio3000.com](https://pokelandia.promptstudio3000.com). Veřejný provoz používá HTTPS, samostatnou službu `pokelandia.service` a databázi v `/var/lib/pokelandia/pokelandia.sqlite`. Vydání jsou pod `/opt/ps3000/apps/pokelandia/releases`. Aktuální vydání vybírá odkaz `current`. Soukromý obsah sbírek a přihlašovací údaje jsou uloženy mimo adresář vydání.

U propojeného účtu najdete v **Profil a nastavení → Otevřít přehled převodu** původní údaje TCG Collector a odkaz na každou kartu. Položky se shodou edice, čísla, jména, jazyka a tisku se přidávají do alba **TCG Collector**. Převod uchovává i položky z jiných edic a rozpory mezi zdroji. Opakování stejného převodu zachová pozdější ruční změny v albu.

### Sběratelská edice V2

Na adrese `/v2/` běží sběratelská edice nad stejným serverem, účty a databází. Adresa `/` vždy otevře stabilní V1. Mezi verzemi přepíná nenápadná nabídka **V1 ▾** v horní liště a přepnutí zachová otevřenou obrazovku. V2 je stejná aplikace, kterou modul `public-v2/v2.js` rozšiřuje o vlastní navigaci, obrazovky, akce a formuláře. Soubory, které `public-v2/` nepřepisuje, se načítají z `public/`. Obrázky jsou jen pod společným `/assets/`. Rozhraní V2 je pod `/api/v2/` v `server/v2/`. Proměnná `POKELANDIA_V2=off` přesměruje `/v2/` na V1. Strategie a fáze V2 jsou v [STRATEGIE-SBERATEL.md](STRATEGIE-SBERATEL.md), odložená širší vize v [POKEMON-HUB-VIZE.md](POKEMON-HUB-VIZE.md).

Ve V2 má detail karty panel **Moje kusy**. U každého kusu jde zapsat stav MT–PO, jazyk, nákupní cenu s měnou, datum, původ, poznámku, fotografii a certifikát. Kusy bez údajů zůstávají platné. Počet kusů dál určuje sbírka z V1. Když se ve V1 počet sníží, zmizí nejdřív kusy s nejméně údaji, odstupňované kusy až nakonec. **Cíle sbírky** sledují základní set (do tištěného počtu), všechny karty, master set nebo vybrané varianty, pro celou sbírku nebo jedno album. **Import a export** načte CSV z Collectr, Dex, Cardmarketu, TCGplayeru i vlastní tabulky. Sloupce se poznají podle hlavičky. Řádky se párují podle ID produktu, edice a čísla nebo jména. Nejasné řádky se v náhledu vyřeší ručně a teprve potom se zapíší do nového nebo vybraného alba. Export obsahuje každý fyzický kus v CSV nebo JSON. **Hodnota a zisk** porovná tržní reference (TCGplayer, jinak Cardmarket) s nákupními cenami kusů v CZK, EUR nebo USD podle kurzu ČNB. Zobrazí rozpad po albech a edicích a největší zisky a ztráty. Zisk se počítá jen z kusů se zadanou cenou. **Sealed ve sbírce** eviduje neotevřená balení z katalogu produktů s nákupní cenou. Tlačítko *Otevřeno* jen odečte jeden kus, režim otevírání balíčků se nepoužívá.

**Kalendář a upozornění** (P5) ukazuje vydání anglických a japonských edic, předpremiéry, produkty a akce z `data/calendar.json`. U každého data je zdroj a stav: oficiálně, ohlášeno, neověřeno. Edice z katalogu s datem vydání se doplní samy. Veřejný kanál `/api/v2/calendar.ics` (parametry `region=en|jp`, `kinds`, `lang`) jde odebírat v kalendáři telefonu, Macu, Outlooku i Google Kalendáře. Upozornění na telefon používají Web Push bez externích služeb. Šifrování podle RFC 8291 a podpis VAPID podle RFC 8292 dělá `server/v2/webpush.mjs` jen pomocí `node:crypto`. Klíč VAPID vznikne při prvním použití a uloží se do tabulky `meta`. Server posílá jen na adresy známých push služeb (Google, Mozilla, Apple, Microsoft). Ve výrobě se každých 5 minut odešlou slevy hlídaných karet, které zaznamenal `wishlist.mjs`, a v 9:00 pražského času den předem připomínky edic. Tabulka `push_log` zajistí, že každá zpráva odejde jednou. Na iPhonu fungují upozornění jen v aplikaci přidané na plochu (iOS 16.4+). Kalendář to uživateli vysvětlí.

**Grading** (P6) ověří certifikát PSA přes veřejné PSA API. Z odpovědi vyplní známku, populaci a údaje ze štítku, najde odpovídající kartu v katalogu a certifikát uloží k vybranému tisku přes stejný endpoint jako V1. Token PSA zadá admin ve V2 v Gradingu (uloží se do `meta`, zpátky se nezobrazí), nebo ho na serveru nastaví proměnná `PSA_TOKEN`. Bez tokenu je ověření „nedostupné“ a zbývá odkaz na psacard.com. Bezplatný plán PSA má 100 dotazů denně. Aplikace jich spotřebuje nejvýš 90 a jeden účet nejvýš 10 (`api_quota`). Nalezené certifikáty se 30 dní berou z tabulky `psa_certs` a limit nečerpají. Kalkulačka „Vyplatí se grading?“ počítá s ceníkem `data/grading-prices.json` (PSA Frankfurt, CGC Mnichov, PCA, ACE) se zdroji a datem ověření. Zobrazí náklad na kartu, minimální prodejní cenu desítky při zadané šanci, očekávaný zisk a varování (limit deklarované hodnoty, minimální počet karet, neznámá doprava).

**Výměny více za více** (P8) umožní poslat návrh s libovolným počtem karet na obou stranách. Rozdíl hodnot se vyrovná doplatkem v CZK, který aplikace jen zapíše a peníze nepřevádí. Žádat jde jen o karty, které partner veřejně nabízí. V protinávrhu i o karty z původního návrhu. Po přijetí se karty obou stran rezervují. Rezervace odečítá i `available()` ve V1 (`server/market.mjs`), takže je nejde nabídnout ani vyměnit dvakrát. Karty se mezi sbírkami přesunou, teprve až předání potvrdí obě strany. Pokud mezitím některá karta zmizí, výměna zůstane otevřená a nic se nepřesune. Párování porovná můj Seznam přání a hledané karty s veřejnými nabídkami ostatních a jejich hledané karty s mými volnými kusy (bez odstupňovaných a rezervovaných). Dokončenou výměnu ohodnotí každá strana jednou (1–5 hvězd). Profil sběratele ukazuje počet výměn, hodnocení, region, způsob předání a vitrínu vybraných alb. Varování (`server/v2/trust.mjs`) upozorní na výměnu, kde dostávám méně než 40 % hodnoty, na karty bez ceny, nového nebo špatně hodnoceného partnera, chybějící region a hodnotu nad 5 000 Kč. Součástí je průvodce rozpoznáním padělků a bezpečnou výměnou. Výpočet bilance sdílí prohlížeč i server v `public-v2/v2-trade-math.js`.

**Další jazyky a éry** (P10): japonské karty mají vlastní katalog `data/jp-catalog.json.gz` (TCGdex, MIT) a vlastní sbírku `jp_holdings`. Do tabulek V1 (`sets`, `cards`, `printings`, `holdings`) se nic japonského nezapisuje, takže V1 japonské karty nikdy nezobrazí (test `tests/jp.test.mjs`). Katalog obsahuje všechny japonské série od PMCG (1996) po MEGA s čísly a japonskými jmény. U pilotních sérií Scarlet & Violet a MEGA má navíc raritu, čísla Pokédexu, ilustrátora, varianty a referenční cenu Cardmarketu. Katalog znovu sestaví `node scripts/build-jp-catalog.mjs [--details=SV,M] [--cache=DIR] [--refresh-prices]`. Odpovědi API se ukládají do mezipaměti, takže opakovaný běh stahuje jen chybějící data. Evropské jazyky se nevedou jako zvláštní katalog, protože jde o stejné karty jako anglické. Jazyk kusu se zapisuje u kusu (P1). Hledání ve všech jazycích najde anglické karty podle německého, francouzského, španělského, italského a portugalského jména z `card-traits.json.gz` a Pokémony podle jména v jakémkoli jazyce včetně japonštiny (katakana i hiragana). Detail karty ukazuje její jméno v dalších jazycích a stránka Pokémona i jeho japonské karty. Adaptér skeneru pro CardCorpus čeká na plán VPS.

**Statistiky balíčků a obsah balení** (P7). Detail produktu má ve V2 panel „Co je uvnitř a které karty“. Ukazuje počet balíčků a jejich edici s postupem sbírky, nejcennějšími kartami a šancí na rarity v daném balení, promo karty napojené na katalog (včetně razítek Pokémon Center a promo čísel jako SM86), seznam karet theme decků a příslušenství. Data pocházejí ze seznamu obsahu výrobce na TCGplayeru (`data/product-extra.json.gz`, sestaví `node scripts/build-product-extra.mjs`, parser je `scripts/product-contents.mjs`). Kurátorovaný obsah má přednost. Statistiky balíčků (`server/v2/packstats.mjs`) spojují publikované šance z `data/pull-rates.json` (`node scripts/build-pull-rates.mjs`) a `data/pack-studies.json` s balíčky sběratelů zapsanými při otevírání ve V1. Do komunitních čísel jde jen celý zapsaný balíček s určenou edicí od sběratele, který souhlasil se sdílením. Čísla se ukážou od 30 balíčků od 5 sběratelů, vždy s Wilsonovým 95% intervalem. **Plán binderu** umí pro hráče filtrovat podle druhu karty, typu (energie), druhu trenéra a edice, řadit podle typu a dát každý typ na novou stránku. Typy jsou z `data/card-types.json.gz` (`node scripts/build-card-types.mjs`, TCGdex).

Změny databáze pro V2 jsou v `server/migrations.mjs`. Jsou číslované přes `PRAGMA user_version` a pouze přidávají nové tabulky, protože návrat k předchozímu vydání nevrací databázi.

```sh
node scripts/check-release.mjs
node scripts/build-release.mjs
```

První příkaz ověří, že oba service workery znají všechny moduly své verze. Druhý spustí testy a do `runtime/releases` zapíše archiv s `RELEASE.json` a kontrolním součtem. Obrázky karet do archivu nepatří. `deploy/activate.sh` je bez samostatného archivu obrázků převezme pevnými odkazy z běžícího vydání.

Při vydání `deploy/activate.sh` ověří kontrolní součet archivu, konfiguraci Caddy a odpověď nové služby. Před přepnutím existující instalace vytvoří konzistentní zálohu a zachová předchozí vydání. Správce může kdykoli vytvořit další zálohu příkazem `node scripts/manage.mjs backup /cesta/k/nove-zaloze.sqlite` s nastavenou proměnnou `POKELANDIA_DB`.

### Obrázky katalogu

Vstup pro `python3 scripts/build-card-images.py INPUT.json OUTPUT` je seznam místních originálů s poli `id`, `set_id`, `number`, `name`, `file`, `source` a `reference`. Skript s knihovnou Pillow kontroluje identitu proti oběma katalogům a zachovává orientaci celé karty. Výstupní `assets/card-fronts` patří do `public/assets/card-fronts`, manifest `card-images.json.gz` do `data`. Před vydáním zkontroluje oba soubory každé položky příkaz `node scripts/check-card-images.mjs`. Karta bez místního obrázku musí být v manifestu uvedená pod `missing` s důvodem. Originály pro karty bez obrázku připraví `node scripts/fetch-card-originals.mjs fetch PRACOVNI_SLOZKA` a hotové obrázky převezme do manifestu i `public/assets/card-fronts` příkaz `node scripts/fetch-card-originals.mjs merge VYSTUP`. Žádný existující soubor se přitom nepřepíše. Celý postup sestavení katalogu všech anglických sérií popisuje [přehled zdrojů](ZDROJE.md), pokrytí a mezery [report pokrytí](KATALOG-POKRYTI.md).
