# Pokelandia · monetizace

Stav k 22. listopadu 2026. Rozbor všech variant, které by mohly přinést peníze při provozu ve velkém, aniž by porušily licence, odradily běžné sběratele nebo zpoplatnily obsah Pokémon. Rozvádí oddíl *Monetizace* ve [strategii V2](STRATEGIE-SBERATEL.md). Částky jsou orientační a podmínky partnerských programů je potřeba před spuštěním ověřit u zdroje.

---

## 1. Pravidla, která drží licence i sběratele

Platí se za **čas, pohodlí, výpočetní výkon a služby**. Za obsah Pokémon se neplatí.

| Vždy zdarma | Může být placené | Nikdy |
|---|---|---|
| Katalog, obrázky karet, jména a čísla | Neomezené hlídače a okamžitá upozornění | Paywall na obrázky, katalog nebo export |
| Evidence sbírky, Missing, cíle | Pokročilá analytika, dlouhá historie, reporty | Reklama vedle obrázků karet |
| Export CSV a JSON, import | Serverový a hromadný sken (stojí výkon) | Oficiální loga a artwork v marketingu |
| Skener v prohlížeči (1 karta) | B2B nástroje pro obchody | NFT, online otevírání balíčků |
| Základní Radar a výměny | Fyzické služby (grading, report pro pojišťovnu), poplatek za nekustodiální escrow ([plán](ESCROW-KRYPTO-PLAN.md)) | Vlastní úschova peněz (fiat i krypto), vlastní platební tržiště |
| | | Přeprodej cizích cenových dat (TCGCSV, Cardmarket) |

**Precedens.** Dex ($4.99 měsíčně, $34.99 ročně, $109 doživotně) a Collectr Pro ($7.99 měsíčně, $59.99 ročně) jsou neoficiální aplikace a předplatné za nástroje vybírají. TPC v roce 2014 žalovala Pokellector, a to kvůli obrázkům a ochranným známkám. Bývalý právník TPC říká, že zásah spouští hlavně vybírání peněz a mediální viditelnost. Odtud plynou dvě věci: změnit název bez „Poké“ a neoznačovat platby jako financování Pokémon projektu.

---

## 2. Co už aplikace umí a dá se na tom stavět

- **Missing a cíle sbírky** (V1 Missing, `server/v2/goals.mjs`) tvoří hotový nákupní seznam. To je přirozený zdroj affiliate příjmů.
- **Pack Advisor a pull rates** (`server/packs.mjs`, `server/pack-study.mjs`) jsou základem optimalizátoru „nejlevnější cesty k setu“.
- **Radar a hlídač** (`server/wishlist.mjs`, `server/market.mjs`) jsou typická placená funkce u konkurence.
- **Hodnota, zisk a historie** (`server/portfolio.mjs`, `server/price-history.mjs`, `server/v2/value.mjs`) jsou základem analytiky a reportu pro pojišťovnu.
- **Kde koupit** (`server/retail.mjs`, `server/cardpeak.mjs`) je připravené místo pro partnerské obchody.
- **Skener** (`server/scan.mjs`, `server/identification.mjs`, Tesseract v prohlížeči) se dá rozšířit o serverový hromadný sken.
- **Import a export CSV** (`server/v2/csv.mjs`, `server/v2/imports.mjs`) je základ pro B2B nástroje obchodů.
- **Ceny v CZK podle kurzu ČNB** jsou výhodou, kterou americká konkurence nemá.

---

## 3. Varianty

### A. Předplatné za nástroje (B2C)

| # | Varianta | Kdo platí a kolik | Proč má základ | Riziko |
|---|---|---|---|---|
| 1 | **Plus**: neomezené hlídače Radaru s okamžitým pushem, historie cen nad 1 rok, ROI po albech a edicích, přehled prodejů pro daně, více cílů, PDF report hodnoty | Sběratel, 59–79 Kč měsíčně nebo 490–690 Kč ročně (pod cenou Dex a Collectr) | Collectr i Dex zpoplatňují stejný typ funkcí | Nízké. Obsah zůstává zdarma |
| 2 | **Zakladatel**: doživotní licence pro prvních ~1 000 lidí | 1 490–1 990 Kč jednorázově | Dex Lifetime $109. Dá peníze na start | Nízké. Závazek provozu do budoucna |
| 3 | **Rodinný tarif**: rodič a 3 děti, dětský režim (fáze P9) | Rodič, ~990 Kč ročně | Platí rodiče, ne děti. Řeší bezpečnost výměn | Nízké. Pozor na GDPR u dětí |
| 4 | **Skener Pro**: celá stránka binderu (9 karet), rozlišení holo, reverse a normal z fotky, měření centrování | Předplatné Plus, nebo kredity (např. 100 skenů za 49 Kč) | Collectr zpoplatňuje neomezený a hromadný sken. Server stojí výkon | Nízké. Fotka opouští prohlížeč, je potřeba souhlas |

### B. Provize z nákupů (affiliate). „Co mi chybí“ je hotový nákupní seznam

| # | Varianta | Kdo platí a kolik | Proč má základ | Riziko |
|---|---|---|---|---|
| 5 | **Cardmarket z Missing a Wishlistu**: odkaz na kartu, export wants listu | Cardmarket. Uživatelský program dává 15 % z provize Cardmarketu, přímé partnerství je k vyjednání | Cardmarket má partnerství s EDHREC pro uživatele z EU, takže s nástrojovými weby spolupracuje | Nízké. Pro sběratele je to užitečné |
| 6 | **Optimalizátor dokončení setu**: kusovky, nebo booster, nebo ETB? Nejlevnější cesta k base a master setu | Zdarma základ, detailní plán v Plus. Nákupy jdou přes affiliate | Data jsou hotová (pull rates, ceny, Missing). Čistá matematika, žádná AI. Na trhu to nikdo nedělá dobře | Nízké. Odhady musí ukazovat nejistotu |
| 7 | **České a slovenské obchody** (Cardpeak a další) | Obchod, 3–8 % nebo platba za proklik, k vyjednání | Ceny v CZK a místní doprava. „Kde koupit“ už existuje | Nízké |
| 8 | **eBay Partner Network** (graded, vintage, JP) a **TCGplayer** (3,5 % přes Impact, pro uživatele z USA) | eBay ~3 % u karet, TCGplayer 3,5 % | Oficiální programy | Nízké |
| 9 | **Příslušenství**: obaly, toploadery, bindery, krabice. Plánovač binderu spočítá „potřebuješ 3 bindery a 400 obalů“ | Obchod nebo Amazon, affiliate | Žádné IP Pokémon. Navazuje na konkrétní potřebu | Nejnižší |
| 10 | **Grading**: kalkulačka vede na PSA, CGC nebo PCA | Affiliate PSA (stránka partnerství existuje, podmínky nejsou veřejné) | PSA otevřela v září 2026 příjem ve Frankfurtu | Nízké |

### C. B2B pro obchody a organizátory

| # | Varianta | Kdo platí a kolik | Proč má základ | Riziko |
|---|---|---|---|---|
| 11 | **Výkupní nástroj (buylist)**: obchodník naskenuje sbírku zákazníka, dostane tržní cenu v CZK a nabídku v % podle stavu | Obchod, 490–1 490 Kč měsíčně | Existují DeckTradr, TCGplayer Pro (Quicklist), BinderPOS a Pulltrader. Žádný z nich nepracuje v CZK a pro CZ | Střední. Licence na zobrazení cen v B2B je potřeba ověřit |
| 12 | **Doplněk pro Shoptet, Shopify a WooCommerce**: katalog, import skladu přes sken, cenová pravidla | Obchod, měsíční poplatek | Shopify má Kori TCG Manager a TCG Cards Market Manager. Shoptet v CZ dominuje a podobný doplněk nemá | Střední. Cenová data spíš z vlastního účtu obchodu |
| 13 | **Partnerské obchody v „Kde koupit“**: viditelně označené, pořadí zůstává podle ceny | Obchod, paušál nebo CPC | Klasická lokální reklama bez obrázků karet | Nízké, pokud se nemanipuluje s pořadím |
| 14 | **Leady na výkup sbírek**: „Chci sbírku prodat“ pošle anonymní souhrn (hodnota, éry) 2–3 obchodům a ty nabídnou cenu | Obchod, 100–300 Kč za lead nebo % z obchodu | Obchody o sbírky stojí. Prodávající dostane soutěž nabídek | Nízké. Vyžaduje souhlas a GDPR |
| 15 | **Agregované tržní přehledy**: co se v ČR a SK nejvíc hledá a co chybí, poptávka podle edic | Obchody a distributoři, report | Jen vlastní anonymní data, ne přeprodej cizích cen | Střední. GDPR, pouze agregace |

### D. Služby s fyzickou složkou

| # | Varianta | Kdo platí a kolik | Proč má základ | Riziko |
|---|---|---|---|---|
| 16 | **Hromadný grading do PSA Frankfurt**: aplikace sesbírá karty, dosáhne objemové ceny (PSA Preferred Pricing nebo PSA Dealer Program) a vybere poplatek za kartu | Sběratel, marže ~100–200 Kč za kartu | Skupinové odesílání je běžná služba v mnoha zemích. Frankfurt ruší clo | Vyšší. Logistika, pojištění zásilek, odpovědnost |
| 17 | **Ocenění sbírky pro pojištění, dědictví nebo prodej**: PDF s datem, zdroji cen a fotkami kusů | Sběratel, 149–490 Kč jednorázově, případně partnerství s pojišťovnou | Data jsou hotová (kusy V2, ceny, historie) | Nízké. Jde o odhad, ne znalecký posudek |
| 18 | **Tisk z plánovače binderu**: štítky, rozdělovače a checklisty s vlastní grafikou, jen názvy a čísla | Sběratel, print-on-demand | Navazuje na fázi P4 | Nízké až střední. Bez log a slova „Pokémon“ na produktu |

### E. Komunita a značka

| # | Varianta | Kdo platí a kolik | Proč má základ | Riziko |
|---|---|---|---|---|
| 19 | **Podporovatel**: dobrovolný příspěvek na provoz a odznak v profilu | Sběratel, libovolně | Nulové náklady | Nízké. Žádná sbírka „na Pokémon projekt“ |
| 20 | **Sponzor sekce** od značek příslušenství nebo grading firem („Radar podporuje …“) | Značka, měsíčně | Tyto firmy cílí přesně na tohle publikum | Nízké |
| 21 | **Týdenní český přehled trhu** (newsletter nebo video) z vlastní historie cen, se sponzorem | Sponzor | Data jsou hotová a dávají obsah zdarma | Nízké |
| 22 | **Display reklama** | Reklamní síť | Pokellector ji používá. V CZ je ale nízká CPM | Odrazuje sběratele, je v rozporu se strategií. Jen jako poslední možnost |

### Vědomě vynecháno

Paywall na obsah, reklama u obrázků, NFT a digitální karty, online otevírání balíčků (už zamítnuto), vlastní tržiště s úschovou peněz u Pokelandie (regulace plateb, MiCA; nekustodiální escrow je povolený od 23. 11. 2026, viz [plán escrow](ESCROW-KRYPTO-PLAN.md)), přeprodej cenových dat třetích stran, poplatek za „ověřeného tradera“ (působí jako placená důvěra).

---

## 4. Jde to bez AI?

Ano. „AI“ je spíš marketingová nálepka. Platí se za pohodlí a výkon.

- **Rozpoznání karty.** OCR sběratelského čísla („135/163“), jména a kódu edice už funguje v prohlížeči. Bez AI jde dál použít perceptuální hash (pHash nebo dHash) proti 21 619 místním obrázkům. Je rychlý, levný a ověřitelný. Embedding model (CardCorpus nad DINOv3) je jen zlepšení pro špatné fotky a pro rozlišení holo a reverse. Proto patří do Pro, protože stojí server. U DINOv3 je třeba ověřit komerční licenci.
- **Co chybí do sbírky.** Je to databázový dotaz a už existuje (Missing, Cíle).
- **Nejlevnější cesta k setu.** Očekávaná hodnota z pull rates a cen. Je to matematika.
- **Centrování a předběžný odhad gradu.** Detekce hran a poměr okrajů, tedy klasické počítačové vidění.

---

## 5. Ilustrativní propočet ve velkém

Jsou to předpoklady, ne prognóza. Konverze předplatného 3 %, affiliate 10 % MAU nakupuje průměrně za 1 000 Kč měsíčně s provizí 2 % (smíšená sazba: Cardmarket nízko, eBay a obchody výš).

| Zdroj | Střední: 15 000 MAU (CZ, SK) | Velký: 150 000 MAU (EU) |
|---|---|---|
| Plus 590 Kč ročně | 450 × 590 ≈ 0,27 mil. Kč | 4 500 × 590 ≈ 2,7 mil. Kč |
| Affiliate | 1 500 × 12 000 × 2 % ≈ 0,36 mil. Kč | 15 000 × 12 000 × 2 % ≈ 3,6 mil. Kč |
| B2B 990 Kč měsíčně | 40 obchodů ≈ 0,48 mil. Kč | 300 obchodů ≈ 3,6 mil. Kč |
| Hromadný grading 150 Kč za kartu | 2 000 karet ≈ 0,3 mil. Kč | 20 000 karet ≈ 3 mil. Kč |
| **Celkem ročně** | **≈ 1,4 mil. Kč** | **≈ 13 mil. Kč** |

Pro srovnání: Collectr má přes 4 miliony uživatelů a osmimístné roční tržby v USD.

---

## 6. Doporučené pořadí

0. **Před první korunou.** Nový název bez „Poké“ (ochranná známka, App Store 5.2.1), firma nebo IČO, obchodní podmínky a GDPR. Ověřit licence TCGCSV, ceníku Cardmarketu a matcheru CardCorpus (DINOv3). DPH OSS pro digitální prodej v EU.
1. **Rychle a s nízkým rizikem.** Affiliate z Missing, Wishlistu a Kde koupit, příslušenství (#9), žádost o partnerství Cardmarketu (#5), Podporovatel (#19).
2. **Předplatné.** Plus (#1) a report hodnoty (#17), Zakladatel jako start (#2), optimalizátor setu (#6) se základem zdarma.
3. **B2B.** Výkupní nástroj (#11), leady na výkup (#14), doplněk pro Shoptet (#12).
4. **Služby.** Hromadný grading do Frankfurtu (#16) a serverový Skener Pro (#4).

---


## Zdroje

- [Collectr – ceny v App Store (App Pricing Lab)](https://apppricinglab.com/iap/apple/1603892248) · [Paywall Collectr (Adapty)](https://adapty.io/paywall-library/collectr/) · [TCG Stacked vs Collectr](https://www.tcgstacked.com/compare/tcg-stacked-vs-collectr)
- [Dex v App Store](https://apps.apple.com/app/id1555489854) · [Ludex v App Store](https://apps.apple.com/us/app/id1616691213)
- [TCGplayer Affiliate Program](https://docs.tcgplayer.com/docs/tcgplayer-affiliate-program) · [Cardmarket Affiliate Program](https://help.cardmarket.com/en/AffiliateProgram) · [Cardmarket × EDHREC](https://edhrec.com/articles/introducing-the-cardmarket-x-edhrec-partnership-for-eu-users/)
- [eBay Partner Network – rate card](https://partnernetwork.ebay.com/our-program/rate-card) · [eBay – trading cards](https://partnernetwork.ebay.de/page/trading-cards)
- [PSA Partnerships](https://www.psacard.com/info/partnerships) · [PSA Sales / Preferred Pricing](https://www.psacard.com/sales)
- [TCGplayer Pro](https://seller.tcgplayer.com/pro) · [BinderPOS](https://binderpos.com) · [DeckTradr](https://apps.apple.com/app/id6748241256) · [Kori TCG Manager](https://apps.shopify.com/kori-tcg-manager) · [TCG Cards Market Manager](https://apps.shopify.com/tcg-market-manager)
- [Pokémon vs Pokellector (2014)](https://www.techdirt.com/articles/20140205/07471826095/pokemon-vs-pokellector-trademarkcopyright-dispute.shtml?cid=126) · [Bývalý právník TPC o zásazích](https://videogameschronicle.com/news/former-pokemon-lawyer-says-fundraising-and-press-coverage-lead-to-fan-project-takedowns)
- [Collectr – BetaKit](https://betakit.com/how-collectr-bootstrapped-a-trading-card-hobby-into-an-eight-figure-business/)
