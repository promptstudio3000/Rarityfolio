# Migrace sbírek z jiných služeb

Plán, jak do Pokelandie co nejsnáz převést sběratele z jiných katalogizačních služeb. Stav k 22. 11. 2026. Fakta o službách pocházejí z jejich nápovědy, obchodních podmínek, obchodů s aplikacemi a z veřejných ukázek exportů na GitHubu. Odkazy jsou v části [Zdroje](#zdroje). Technické zadání pro workery je v [MIGRACE-WORKERY-ZADANI.md](MIGRACE-WORKERY-ZADANI.md).

## Shrnutí

- **Žádná velká služba nenabízí cizí aplikaci přístup ke sbírce uživatele.** Rozhraní TCGplayeru i Cardmarketu nové aplikace nepřijímají. Collectr, Pokellector a Dex veřejné API nemají.
- **Přihlášení za uživatele do cizí služby stavět nebudeme.** Collectr, TCGplayer, Pokellector, eBay, CollX, CGC i PSA v podmínkách zakazují automatizovaný přístup nebo sdílení přihlašovacích údajů. Hesla bychom museli ukládat vratně. Při zablokování by navíc přišla o IP adresu i další aplikace na sdíleném VPS.
- **Hlavní cestou je export, který si uživatel stáhne sám.** Mají ho TCGplayer (zdarma, s ID produktu), PriceCharting (zdarma jednou týdně), Collectr Pro, Dex+, TCG Collector Premium, Dragon Shield Premium, CollX Pro a Ludex Standard. Aplikace už CSV import má. Pro skutečné formáty ale potřebuje opravy, protože dnes některé řádky zapíše potichu špatně (kap. 3.2).
- **Pro uživatele bez placeného exportu** jsou tři cesty bez rizika: žádost o data podle čl. 20 GDPR (zdarma do měsíce), snímky obrazovky rozpoznané AI a rychlé odškrtání karet po edicích. U webových služeb stačí i uložená stránka.
- **Workery na VPS** stáhnou sdílené tabulky, zpracují uložené stránky, snímky a e-maily s objednávkami a ověří certifikáty PSA. Do sbírky nic nezapisují. Výsledek předají do náhledu importu a uživatel ho potvrdí jedním krokem, který jde celý vrátit.

## 1. Mapa služeb

Pořadí podle velikosti a přínosu pro české a evropské sběratele. Počty hodnocení jsou z App Storu a Google Play k 22. 11. 2026.

| Služba | Velikost | Export sbírky | Klíč pro párování | Cesta do Pokelandie | Priorita |
| --- | --- | --- | --- | --- | --- |
| **Collectr** | iOS 70,6 tis. hodnocení, Android 1M+, sám uvádí přes 4 mil. uživatelů | CSV jen v Pro (7,99 USD/měs.), přijde e-mailem | edice + číslo + jméno, bez ID a jazyka | CSV, GDPR žádost, snímky | **1** |
| **TCGplayer** (aplikace) | iOS 19,4 tis., Android 1M+ | CSV zdarma, po seznamech | **Product ID** + SKU | CSV | **1** |
| **PriceCharting** | iOS 28 tis. | CSV zdarma 1× týdně (ZIP e-mailem) | vlastní `id`, jméno s variantou v jednom poli | CSV | **2** |
| **Cardmarket** | páteř trhu v EU, ~500 tis. aktivních | sbírku nevede; export skladu pro prodejce | `idProduct` | export skladu, e-maily s objednávkami | **2** |
| **Dex** | iOS 14,7 tis. | CSV v Dex+ (3,99 USD/měs.), středníky | Id, edice, varianta | CSV | **2** |
| **TCG Collector** | jen web | CSV v Premium; veřejný přehled sbírky | edice + číslo, opakované řádky se sčítají | CSV, uložená stránka, odkaz | **2** (převod už existuje) |
| **Pokellector** | iOS 3,8 tis. (bez aktualizace od 10/2024), Android 1M+ | žádný | — | GDPR žádost, snímky, odškrtání po edicích | **3** |
| **Pokécardex** (FR) | Android 1M+, ~1,6 mil. instalací | jen snímky a proxy tisk | — | snímky, odškrtání po edicích | **3** (EU) |
| **Dragon Shield Poké TCG Scanner** | iOS 14 tis. | CSV/text v Premium (3,99 USD/měs.) | edice, číslo, tisk; 1. řádek `sep=,` | CSV | **3** |
| **CollX**, **Ludex** | iOS 51 tis. / 28 tis., hlavně sportovní karty | CSV v Pro / Standard | hlavička nezjištěna | CSV po ověření | **3** |
| **PSA**, **CGC** | PSA: 335 tis. registrovaných setů | bez exportu; PSA má API na certifikát (100 dotazů/den zdarma) | číslo certifikátu | seznam certifikátů, foto štítku | **2** pro odstupňované |
| **eBay** | — | jen žádost o data; Trading API vidí 60 dní nákupů | — | e-maily s objednávkami | **4** |
| **PokeData**, **Card Ladder** | menší | bez exportu; API PokeData jen pro osobní nekomerční použití | — | snímky | **4** |
| **Pokeka Tracker** (JP) | iOS JP 275 | CSV nákupů a prodejů v Pro | — | později, s japonským katalogem | **4** |
| **Tabulky** (Excel, Numbers, Google) | mnoho sběratelů | CSV | podle sloupců | CSV, odkaz na Google tabulku | **1** |

Hlavičky exportů ze skutečných souborů (veřejné ukázky na GitHubu, ověřeno 22. 11.):

```
Collectr       Portfolio Name,Category,Set,Product Name,Card Number,Rarity,Variance,Grade,Card Condition,Average Cost Paid,Quantity,Market Price (As of 2026-08-26),Price Override,Watchlist,Date Added,Notes
TCGplayer      Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,Rarity,Product ID,SKU,Price,Price Each
TCG Collector  TCG region,Expansion,Card number,Card number sorting order,Card name,Rarity,Card variant,Card language,Card condition,Note,Quantity
PriceCharting  id,product-name,console-name,price-in-pennies,include-string,condition-string,sku,notes,cost-basis-in-pennies,quantity,date-entered,date-purchased,grading-company,grading-cert-id,folder
Cardmarket     "idArticle";"idProduct";"English Name";"Local Name";"Exp.";"Exp. Name";"Price";"Language";"Condition";"Foil?";"Signed?";"Playset?";"Altered?";"Comments";"Amount";… (ukázka z MTG, u Pokémonů navíc isReverseHolo)
Dragon Shield  sep=,  ⏎  Quantity,Trade Quantity,Card Name,Set Code,Set Name,Card Number,Condition,Printing,Language (ukázka z MTG)
Dex            Id;Name;Set;Rarity;Variant… (jen část hlavičky)
```

Užitečné podrobnosti:
- **Collectr** dává japonské a čínské karty jen jako `(JP)` nebo `(CN)` ve jméně. Řádky s `Watchlist=true` nejsou vlastněné karty. Sloupec tržní ceny nese v názvu datum exportu.
- **TCGplayer** je de facto standard. Collectr sám importuje jen CSV z aplikace TCGplayer a vyžaduje jeho Product ID.
- **PriceCharting** má ve `product-name` jméno, variantu i číslo, např. `Charizard [Reverse Holo] #156`. Jeho ceny podle podmínek nesmíme přebírat, převezmeme jen vlastní údaje uživatele (počet, nákupní cena, datum, certifikát, složka).

## 2. Jak data předat

| Cesta | Riziko | Použití v Pokelandii |
| --- | --- | --- |
| **A. Soubor exportu od uživatele** | nízké | Hlavní cesta pro všechny služby s exportem. Data jsou uživatele a jeho seznam není „podstatná část“ cizí databáze. Ceny ani obrázky ze zdroje nepřebíráme. |
| **B. Veřejný odkaz zpracovaný serverem** | střední | Jen na klik uživatele, jeden průchod, šetrně a s poctivým User-Agentem. Konec při blokaci nebo CAPTCHA. Nepoužijeme tam, kde to podmínky nebo `robots.txt` zakazují: Collectr zakazuje `/profile/` a scraping profilů, Pokellector jakoukoli automatizaci. Prakticky jen Google tabulky a případně TCG Collector. |
| **C. Přihlášení za uživatele jeho heslem** | **vysoké** | **Nestavět.** Porušuje podmínky téměř všech služeb. V USA s tím souvisí trestní riziko podle CFAA (případ Power Ventures), v EU zásah do systému bez svolení provozovatele (směrnice 2013/40, u nás § 230 TZ). Hesla bychom museli ukládat vratně. Chyběla by podpora 2FA a přihlášení přes Apple nebo Google. |
| **D. Rozšíření prohlížeče nebo bookmarklet v relaci uživatele** | střední | Až později a po právní kontrole. Případ Meta v. BrandTotal ukazuje, že i rozšíření může porušit smlouvu. Pokud vůbec, tak jen `activeTab` na stránce sbírky, převod na CSV v prohlížeči a ruční nahrání. Chrome Web Store vyžaduje viditelné upozornění a souhlas. |
| **E. Snímky obrazovky nebo video, OCR a AI** | nízké právně, střední v přesnosti | Záchrana pro aplikace bez exportu (Pokellector, Pokécardex, Collectr bez Pro). Každý řádek potvrdí uživatel. Snímky po zpracování smažeme. Ollama Cloud je zpracovatel mimo EU, takže to musí uvádět zásady ochrany soukromí. |
| **F. Žádost o přenositelnost podle čl. 20 GDPR** | nízké, pomalé | Sbírka zadaná uživatelem je „poskytnutý“ osobní údaj. Služba musí odpovědět do měsíce a zdarma, a to i když export jinak zpoplatňuje. Přímý přenos mezi službami vynutit nejde. Nabídneme šablonu, kterou uživatel odešle sám. |
| **G. Oficiální API a OAuth** | nízké, ale nedostupné | TCGplayer i Cardmarket nové žádosti nepřijímají. TCG Collector osobní projekty neschvaluje. Collectru a TCG Collectoru můžeme nabídnout partnerský export. |
| **H. E-maily s objednávkami** (Cardmarket, TCGplayer, eBay) | nízké | Uživatel nahraje `.eml` nebo `.mbox` (např. z Google Takeout). Přinese nákupní cenu i datum. Jsou to vlastní e-maily uživatele. |

## 3. Co se s čím tluče

### 3.1 Podmínky služeb a právo

- **Uživatelův plán „přihlásit se za uživatele, projít katalog a naskenovat ho AI“ je cesta C.** Narazí na podmínky Collectr („crawling, scraping… user profiles“), Pokellector („not use automated means… managing collections“), CollX, eBay, PSA i CGC. Navrhovaná náhrada dá stejný výsledek bez hesla. Uživatel udělá export nebo snímky a naši AI pustíme na ně, ne na cizí web.
- **Ceny a obrázky ze zdrojů nepřebíráme.** PriceCharting zakazuje použití cen v software pro třetí strany. Obrázky karet mají vlastní práva. Pokelandie má vlastní katalog, ceny i obrázky.
- **Loga cizích služeb** v průvodci jen jako text s názvem služby, nebo se souhlasem vlastníka. Text „Pokelandie není spojena se službou X“ zabrání dojmu partnerství.
- **Zásady ochrany soukromí** musí uvést nové zpracování: nahrané soubory, snímky (Ollama Cloud), e-maily, dobu uložení 24 h a právní základ (smlouva, žádost uživatele).

### 3.2 V kódu Pokelandie (ověřeno 22. 11. 2026)

**Stav: fáze F0 je hotová a od 22. 11. 2026 večer běží v produkci** (vydání `20261122-1645-4e65e800`). Body níže opravuje `server/v2/imports.mjs` se slovníkem `server/v2/import-vocab.mjs`. Ověřují je `tests/import-sources.test.mjs` se soubory `tests/fixtures/import/` a kontrola proti plnému katalogu (42 083 tisků). Zbývá: kontrola odkazů pro workery (SSRF) a ověření na skutečných exportech uživatelů.

Hlavičky z kap. 1 s ukázkovými řádky jsem prohnal tehdejším `server/v2/imports.mjs`. Import před opravou:

| Problém | Dopad | Oprava |
| --- | --- | --- |
| `1st Edition Holofoil` (TCGplayer, Collectr) se u Jungle, Fossil, Neo a dalších spárovalo s tiskem **Unlimited Holo**, u Base Setu skončilo jako nejasné bez správného kandidáta | nejdražší karty skončí jako levnější tisk, uživatel o tom neví | `1st Edition`, `Shadowless`, `Unlimited` poznat před obecným „holo“; 1st Edition nikdy nespadne na Unlimited |
| TCGplayer používá u **10 221 produktů** jedno Product ID pro Normal i Reverse a import bral variantu, která byla v indexu poslední | běžná karta se zapsala jako Reverse a obráceně | rozhoduje sloupec `Printing`; vlastní produkt Poké Ball nebo Master Ball má přednost |
| Export TCGplayer se pozná jen jako „obecná tabulka“ | sloupec `Price` (tržní cena) se uloží jako **nákupní cena v Kč** | rozpoznat hlavičku `Simple Name`/`Product ID`/`SKU`, tržní cenu nikdy nebrat jako nákupní |
| TCG Collector: `Card variant` a `Card language` se nenamapují | reverse holo se zapíše jako Normal | doplnit názvy sloupců a slovník variant TCG Collector |
| Collectr: řádky `Watchlist=true` se importují | sledované karty se objeví jako vlastněné | vynechat s důvodem `watchlist` |
| Collectr: `(JP)` a `(CN)` ve jméně se nečtou | japonská karta se může spárovat s anglickou | jazyk z přípony jména; japonské do `jp_holdings` |
| Japonské řádky obecně končí „nespárováno: jazyk“ | přestože Pokelandie má japonský katalog i sbírku | párovat proti `data/jp-catalog.json.gz` |
| PriceCharting: nenamapuje se nic kromě počtu | import skončí chybou `unknown_columns` | vlastní parser `product-name` a `console-name`, ceny v haléřích |
| Cardmarket: jazyk jako číslo (`1`) → `xx` | **všechny řádky** nespárované | číselník jazyků Cardmarketu; `Price` je prodejní, ne nákupní cena |
| Dragon Shield: první řádek `sep=,` | import skončí chybou `unknown_columns` | přeskočit řádek `sep=` |
| Opakovaný import vždy přičítá | druhý pokus zdvojí sbírku | pamatovat `source_key` a ukázat jen rozdíl |
| Celý import jde do jednoho alba | portfolia Collectr, složky Dex a PriceCharting se slijí | volba „alba podle zdroje“ |
| `external_profiles` má klíč `user_id` | jeden uživatel = jedna propojená služba | nová tabulka `import_sources` |
| `url()` kontroluje jen `https:` | worker by šel nasměrovat na vnitřní adresy (SSRF) | seznam povolených hostů a zákaz soukromých IP |
| Ověření PSA: aplikace nejvýš 90 dotazů denně, účet 10 | 300 slabů by se ověřovalo měsíc | fronta rozložená do dnů, ověřit až po importu; nebo placený plán PSA |

Ukázkové řádky jsem sestavil podle skutečných hlaviček. Formát hodnot (zejména jazyk u Cardmarketu a Dex) je potřeba potvrdit na skutečném exportu.

Dobré zprávy: potvrzení importu je jeden požadavek, takže je v *Historii změn* jedním krokem a jde celé vrátit. Náhled s ruční opravou nejasných řádků už existuje. Ceny s oddělovačem tisíců (`"1,055.48"`) se čtou správně.

### 3.3 Provoz

- VPS je sdílený s ~30 aplikacemi: 4 jádra, volných ~8 GB RAM, **disk plný z 92 %** (volných 16 GB). Chybí Chromium, Tesseract i bsdtar, `ffmpeg` je k dispozici. Worker tedy bez headless prohlížeče, s limitem paměti, kvótou nahrávek a mazáním po 24 hodinách.
- Server má Node 24.14.1 se SQLite 3.51.2, Mac novější verzi. Nové SQL se musí otestovat i na serveru.
- Nad projektem souběžně pracují další sezení a projekt není v Gitu. Změny ve sdílených souborech (`imports.mjs`, `migrations.mjs`, `sw.js`) se musí domluvit s koordinačním sezením a nasazovat přes něj.

## 4. Průvodce po registraci

Průvodce se otevře hned po registraci a zůstane dostupný v *Sbírka → Import a export*. Vždy jde přeskočit.

1. **„Máš sbírku jinde?“** Dlaždice služeb v pořadí podle priority: Collectr, TCGplayer, Tabulka, PriceCharting, Cardmarket, Dex, TCG Collector, Pokellector, Pokécardex, Dragon Shield, CollX/Ludex, Certifikáty PSA/CGC. Na konci *Fyzické karty (skener)* a *Začínám od nuly*. Jazyk rozhraní a měna se převezmou z profilu.
2. **Návod pro zvolenou službu ve třech krocích**, např. u Collectr: *Portfolio → ⋯ → Export → CSV přijde e-mailem → nahraj sem*. U placeného exportu hned nabídne alternativy: *Nemám Pro* → šablona žádosti GDPR, snímky obrazovky, odškrtání po edicích. Návody má vlastní tým v `data/import-guides.json` s datem ověření.
3. **Jedno pole pro cokoli**: CSV/TSV, uložená stránka `.html`, e-maily `.eml`/`.mbox`, snímky a video, nebo vložený odkaz. Zdroj se pozná z obsahu, ne z dlaždice. Když se dlaždice a obsah neshodují, aplikace to jen oznámí.
4. **Zpracování**: CSV hned, ostatní jako úloha na pozadí s průběhem. *Můžeš zavřít okno, dáme vědět.* Upozornění přijde přes existující Web Push.
5. **Náhled**: „1 245 karet přesně · 37 k potvrzení · 12 nenalezeno“. U nejasných kandidáti s vlastními obrázky Pokelandie, hromadné akce (např. *u všech „Reverse Holofoil“ vyber Reverse*) a stažení nenalezených řádků jako CSV. U snímků je vedle každého řádku výřez snímku.
6. **Potvrzení**: alba podle zdroje (portfolio nebo složka) nebo jedno album, měna nákupních cen. Zapíše se jedním krokem.
7. **Hotovo**: počet karet, hodnota sbírky, *Vrátit celý import* a další kroky: cíle sbírky, Chybějící, wishlist. Později *Aktualizovat ze stejného zdroje* ukáže jen rozdíl.

Rychlé odškrtání po edicích (pro Pokellector a Pokécardex, kde se sbírá po setech): mřížka edice s vlastními obrázky. Klepnutí přidá kus, dlouhé podržení vybere tisk. Řádek „všechny reverse“ přidá celou řadu najednou. Využije stávající detail edice a Chybějící.

## 5. Architektura

Podrobně v [zadání pro workery](MIGRACE-WORKERY-ZADANI.md). Ve zkratce:

- Párování s katalogem a zápis do sbírky zůstávají v hlavním serveru (`server/v2/imports.mjs`). Jen tak platí *Historie změn* a jediný zapisující do SQLite.
- Samostatná služba `pokelandia-import.service` na stejném VPS zpracuje úlohy, které trvají déle nebo potřebují síť či AI. Výsledek pošle jako jednotné řádky (PIR) přes interní rozhraní do náhledu importu.
- Úlohy, limity a stav eviduje tabulka `import_jobs` v hlavní databázi (nová migrace, jen přidává).

## 6. Fáze

| Fáze | Obsah | Kde | Odhad |
| --- | --- | --- | --- |
| **F0 · Opravy importu a průvodce** ✓ | opravy z kap. 3.2, slovníky variant podle služby, přesné předvolby hlaviček, japonské řádky, opakovaný import bez zdvojení, alba podle zdroje, certifikáty z PriceChartingu, průvodce po registraci, návody, šablona GDPR, testovací soubory pro každý formát | hlavní aplikace | nasazeno 22. 11. (vydání 1645) |
| **F0.5 · Automatizace** ✓ | aliasy edic TCGplayeru (`data/import-set-aliases.json`), značky ve jménech („(Pokemon Center Exclusive)“, „[Staff]“), přesné mapování produkt + podtyp, jména v dalších jazycích, návrhy pro nenalezené řádky, jedna volba vyřeší podobné řádky, tlačítko „Doplnit odhadem“, více souborů, ZIP a XLSX v prohlížeči | hlavní aplikace | hotovo 22. 11. večer |
| **F1 · Worker a bezrizikové adaptéry** | služba, `import_jobs`, interní rozhraní, odkaz na Google tabulku, uložená stránka (TCG Collector, PriceCharting, web TCGplayer), seznam certifikátů PSA s frontou | VPS | 3–4 dny |
| **F2 · AI a e-maily** | snímky a video (ffmpeg + Ollama Cloud), e-maily s objednávkami Cardmarket a TCGplayer, odškrtání po edicích, sken stránky binderu (9 karet) navázaný na stávající skener | VPS + aplikace | 5–8 dní |
| **F3 · Volitelně** | veřejný profil TCG Collector, rozšíření prohlížeče (jen převod na CSV), eBay Trading API (60 dní), partnerské exporty, japonské aplikace | po právní kontrole | — |
| **Nikdy** | přihlašování hesly uživatele, obcházení CAPTCHA a ochrany Cloudflare, scraping profilů Collectr a Pokellector, převzetí cen a obrázků zdroje | — | — |

F0 přinese nejvíc a nepotřebuje VPS. Většina sběratelů Collectr a TCGplayer má CSV a dnes by část řádků dopadla potichu špatně.

### Stav F1 a F2 (22. 11. 2026 večer)

Hotové v hlavním serveru, bez samostatné služby. Zátěž je malá: jeden požadavek na soubor, odkaz nebo snímek.
- **Odkaz na Google tabulku** (`POST /api/v2/import-url`). Povolené jsou jen `docs.google.com` a `*.googleusercontent.com`, každé přesměrování se kontroluje a adresy hostů musí být veřejné. Přijme se jen CSV, nejvýš 4,4 MB.
- **Snímky obrazovky přes AI** (`POST /api/v2/import-screenshot`, `server/v2/import-ai.mjs`). Jen pro členy, nejvýš 60 snímků za 10 minut. Model `POKELANDIA_IMPORT_VISION_MODEL`, jinak `OLLAMA_VISION_MODEL`, jinak `kimi-k3`. Každý řádek čeká na potvrzení, překryvy se nezdvojí a snímky se neukládají. Na zkušebním seznamu z telefonu přečetl kimi-k3 6 z 6 karet za 3,5 s. Na francouzském seznamu přečetl 4 ze 4 karet i s počty. Hodnoticí sada ze skutečných aplikací zatím chybí.

Zbývá:
- hromadné certifikáty PSA, které brzdí limit 10 ověření na účet denně;
- e-maily s objednávkami (chybí skutečné e-maily pro šablony);
- uložené stránky TCG Collectoru a PriceChartingu (chybí ukázky HTML);
- samostatný worker pro video.

Zadání v `MIGRACE-WORKERY-ZADANI.md` pro ně platí dál.

### Měření automatického párování

Skript `scripts/measure-import.mjs` sestaví exporty ze staženého TCGCSV (222 edic, 42 265 řádků) ve tvaru TCGplayeru a Collectr. Porovná je s tisky, které katalog přiřadil produktům TCGplayeru (30 715 řádků se známou odpovědí).

| | Před F0.5 | Po F0.5 |
| --- | --- | --- |
| TCGplayer s Product ID: správně | 94,1 % | **99,6 %** |
| TCGplayer: chybně / k rozhodnutí / nespárováno | 0,47 % / 731 / 934 | 0,33 % / 20 / 0 |
| Collectr bez ID: správně | 85,5 % | **97,5 %** |
| Collectr: chybně / k rozhodnutí / nespárováno | 0,54 % / 874 / 3 404 | 0,75 % / 533 / 8 |

Polovina „chybných“ řádků se liší jen podvariantou téhož tisku. Jde o řadu copyrightu u Fossil a Jungle a o „no e-reader“, které TCGplayer nerozlišuje. Další část jsou zjevné chyby v referenčních datech, například Radiant Collection u Legendary Treasures nebo poloviční balíčky trenérských sad. Řádky k rozhodnutí v Collectr jsou z 80 % stejné karty v různých balíčcích mistrovství světa téhož roku.

## 7. Měření

- podíl řádků spárovaných přesně, podle služby (cíl: TCGplayer ≥ 98 %, Collectr ≥ 90 %, snímky ≥ 75 % před ruční opravou),
- podíl registrací, které průvodce dokončí, a čas do první importované karty,
- podíl importů vrácených do 24 hodin (signál špatného párování),
- chyby podle adaptéru a kódu.

Do měření nepatří obsah řádků ani identita uživatele, jen počty.

## 8. Otázky, které rozhoduje uživatel

1. Dodat skutečné exporty (vlastní účty na Collectr, TCGplayer, PriceCharting, Dex, TCG Collector, i zkušební Pro). Testovací soubory z GitHubu stačí na vývoj, ne na převzetí.
2. Souhlas s instalací `tesseract-ocr` na VPS (jinak OCR jen přes Ollama Cloud) a s rozpočtem na AI zpracování snímků.
3. Kontakt a adresa stránky popisu importního bota, text do zásad ochrany soukromí.
4. Oslovit Collectr a TCG Collector kvůli partnerskému exportu?

## Zdroje

- Collectr: [Import/Export](https://getcollectr.notion.site/Import-Export-Your-Collection-9aa6e5f4d0cd4efb995dadc992760c8e) · [Pro](https://getcollectr.com/pro) · [Podmínky](https://getcollectr.com/terms-and-conditions)
- TCGplayer: [FAQ aplikace (export)](https://help.tcgplayer.com/hc/en-us/articles/115009506407) · [Nastavení CSV](https://help.tcgplayer.com/hc/en-us/articles/23531246396183) · [API uzavřeno](https://docs.tcgplayer.com/docs/getting-started) · [Podmínky](https://help.tcgplayer.com/hc/en-us/articles/205004918)
- Dex: [Import a export](https://dextcg.com/help/troubleshooting/importing-your-collection-into-dex) · [Podmínky](https://dextcg.com/terms-of-service)
- Pokellector: [Podmínky](https://www.pokellector.com/terms)
- TCG Collector: [Premium](https://www.tcgcollector.com/premium)
- PriceCharting: [FAQ](https://www.pricecharting.com/faq) · [API](https://www.pricecharting.com/api-documentation) · [Podmínky](https://www.pricecharting.com/page/terms-of-service)
- Cardmarket: [API nepřijímá žádosti](https://help.cardmarket.com/en/cardmarket-api) · [Dokumentace API](https://apiv2.cardmarket.com/ws/documentation)
- PSA: [Veřejné API](https://www.psacard.com/publicapi/documentation) · Collectors: [Uživatelská smlouva](https://www.collectors.com/UserAgreement) · CGC: [Podmínky](https://www.cgccards.com/legal/terms-of-use/)
- CollX: [Pro](https://collx.app/collx-pro) · [Podmínky](https://collx.app/terms) · Ludex: [Export CSV](https://help.ludex.com/en_us/how-to-export-your-card-collection-data-csv-SkG2F0f2bl) · Pokécardex: [Changelog](https://www.pokecardex.com/es/changelog) · PokeData: [Podmínky API](https://www.pokedata.io/api-terms)
- eBay: [GetMyeBayBuying](https://developer.ebay.com/Devzone/XML/docs/Reference/ebay/GetMyeBayBuying.html) · [Uživatelská smlouva](https://www.ebay.com/help/policies/member-behaviour-policies/user-agreement?id=4259)
- Právo: [čl. 20 GDPR](https://gdpr-info.eu/art-20-gdpr/) · [Pokyny EDPB k přenositelnosti](https://edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-right-data-portability-under-regulation-2016679_en) · [Ryanair C-30/14](https://www.pinsentmasons.com/out-law/news/website-operators-can-prohibit-screen-scraping-of-unprotected-data-via-terms-and-conditions-says-eu-court-in-ryanair-case) · [Meta v. Bright Data](https://blog.ericgoldman.org/archives/2024/01/game-on-bright-data-scores-major-victory-in-web-scraping-dispute-with-meta-guest-blog-post.htm) · [Power Ventures](https://law.justia.com/cases/federal/appellate-courts/ca9/13-17102/13-17102-2016-12-09.html) · [Směrnice 2013/40](https://eur-lex.europa.eu/eli/dir/2013/40) · [Chrome Web Store: údaje uživatelů](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- Vzory průvodců: [Letterboxd](https://letterboxd.com/about/importing-data/) · [Archidekt](https://archidekt.com/news/5891613) · [ManaBox](https://manabox.app/guides/collection/import-export/) · [CollectHolo](https://www.collectholo.com/help-center/guides/bulk-import)
- Ukázky exportů na GitHubu: `ry-cen/prizecheck` (`docs/planning/collection-import/…/tracker-export-formats.md`), `pmerrild/ptcg_collection`, `shiftregister-vg/card-craft`, `lootlabs412/loot-labs`, `ojandali93/truepoint-server`
