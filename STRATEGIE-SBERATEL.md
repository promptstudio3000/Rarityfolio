# Pokelandia pro sběratele · strategie V2

Stav k 22. listopadu 2026. Dokument vybírá z širší [vize Pokémon hubu](POKEMON-HUB-VIZE.md) jen to, co pomáhá sběratelům karet. Funkce se staví ve verzi V2 na adrese `/v2/`. V1 zůstává výchozí a přepínač je nenápadně v hlavičce („V1 ▾“).

## Pozice

Nejpřesnější a nejférovější evidence Pokémon karet pro evropské sběratele. Počítá se každý tisk, ceny jsou z evropského trhu v CZK a EUR, nic základního není za paywallem a sbírka je ve výchozím stavu soukromá.

## Co sběratelé chtějí

Pořadí vychází z recenzí v obchodech s aplikacemi, vláken na Elite Fourum a popisů konkurenčních funkcí. Reddit se při průzkumu nepodařilo číst, proto je pořadí orientační.

| # | Přání | Jak to řeší konkurence | Pokelandia dnes |
|---|---|---|---|
| 1 | Master set se všemi variantami, včetně reverse s Poké Ball a Master Ball a razítek | Pokellector bere kartu s reverse jako chybějící, Collectr reverse do procenta nepočítá | Doložené tisky a Missing pro karty i tisky. Chybí volitelné cíle |
| 2 | Japonské a promo karty | Dex umí JP a CN, Collectr má mezery v JP promech | Jen EN, promo edice podrobně |
| 3 | Základ bez paywallu | Collectr zpoplatňuje export a hromadný sken, PriceCharting wishlist | Vše zdarma |
| 4 | Skener rozliší holo, reverse a normal, umí i hromadně | Častá stížnost u všech | OCR v prohlížeči, výběr tisku potvrzuje uživatel |
| 5 | Nákupní cena, datum, zisk a ztráta | Collectr Pro, PSA registry | Chybí |
| 6 | Stav každého kusu | Několik nových aplikací | Chybí, kusy jsou jen počet |
| 7 | Sealed ve sbírce | Collectr částečně, ostatní ne | Katalog balení ano, vlastnictví ne |
| 8 | Ruční doplnění chybějícího tisku | U Collectr čekání až rok | Fronta ověření pro správce |
| 9 | Import a export CSV | Mnoho sběratelů drží tabulky | Export JSON, převod z TCG Collector |
| 10 | Sbírky podle Pokémona a ilustrátora | Dex složky, tabulky „Umbreon grandmaster“ | Chybí, data jsou připravená v `data/card-traits.json.gz` |
| 11 | Plán binderu a Pokédex binder 1–1025 | Samostatné nástroje (Binderdex, Binder Forge) | Chybí |
| 12 | Soukromí | Malé aplikace se tím chlubí | Sbírka soukromá, sken v prohlížeči |

[Pokellector v App Store](https://apps.apple.com/us/app/id600580227) · [Collectr v App Store](https://apps.apple.com/us/app/id1603892248) · [Elite Fourum – aplikace na sbírky](https://www.elitefourum.com/t/collection-tracking-apps/47911) · [Elite Fourum – Umbreon grandmaster](https://www.elitefourum.com/t/umbreon-grandmaster-set/63439/3)

## Pět hlavních směrů

1. **Kus jako základní jednotka.** Každý kus může mít stav podle škály Cardmarketu (MT, NM, EX, GD, LP, PL, PO), jazyk, nákupní cenu s měnou, datum, původ a fotografii. Kusy bez údajů zůstávají platné. Na tom stojí zisk a ztráta, ceny podle stavu i férové výměny.
2. **Cíle, import a export.** Sběratel si zvolí základní set, master set nebo vlastní výběr variant. Import přijme CSV z Collectr, Dex, export vlastních nabídek z Cardmarketu a obecnou tabulku. Export je vždy zdarma.
3. **Hodnota v čase a sealed.** Denní snímek hodnoty po měnách a v CZK, zisk a ztráta po albu a edici, balení s nákupní cenou. Otevření balení navazuje na záznam otevřených balíčků.
4. **Sbírání podle sebe.** Sbírky podle Pokémona a ilustrátora, Pokédex binder s nejlevnější chybějící kartou v CZK a plánovač binderu po stranách. Data pro 1 009 druhů a 306 ilustrátorů jsou z TCGdex.
5. **Další jazyky a starší éry.** Nejdřív JP, potom DE, FR, IT a ES. Starší éry přes CardCorpus podle [plánu pro VPS](POKEMON-COLLECTOR-VPS-plan.md).

## Funkce podle pilířů

| Pilíř | Funkce | Fáze V2 |
|---|---|---|
| Přesnost | Kusy s údaji, export CSV a JSON, návrh chybějícího tisku | P1 |
| Přesnost | Cíle sbírky, import CSV s náhledem a frontou nespárovaných řádků | P2 |
| Hodnota | Snímky hodnoty, zisk a ztráta, sealed ve sbírce | P3 |
| Sbírání podle sebe | Pokémoni, ilustrátoři, Pokédex binder, plánovač binderu | P4 |
| Hodnota | Kalendář sběratele s iCal, upozornění přes web push | P5 |
| Hodnota | Vyhledání certifikátu PSA, kalkulačka gradingu | P6 |
| Zadávání | Balíčky navázané na produkt, komunitní pull rates, hromadný sken | P7 |
| Výměny a důvěra | Výměna více za více, párování nabídek, hodnocení, vitrína, padělky | P8 |
| Výměny a důvěra | Rodinné účty a dětský režim | P9 |
| Přesnost | JP a evropské jazyky, starší éry, skener CardCorpus | P10 |

**Grading z ČR.** PSA přijímá od 15. září 2026 přímé zásilky ve Frankfurtu, bez cla v rámci EU. Ceník v eurech zatím uvádějí jen sekundární zdroje. CGC má pobočku v Mnichově, CGC UK a ACE jsou za celní hranicí, PCA ve Francii je levné. Kalkulačka bude pracovat s ceníky se zdrojem a datem. Ceny gradovaných karet zatím zadává uživatel. [PSA ve Frankfurtu](https://www.si.com/collectibles/psa-reorganizes-services-levels-opens-new-tier-european-facility) · [Grading v UK a Evropě](https://pregradecards.com/blog/card-grading-uk-europe-guide-2026) · [PSA Public API](https://www.psacard.com/publicapi/documentation)

**Pull rates.** TCGplayer otevírá vlastní vzorky v tisících balíčků. Komunita počítá i otevírání ze streamů. Malá aplikace dokáže spolehlivě odhadnout šance po třídách rarity, ne po jednotlivých kartách. Pro Illustration Rare s přesností ±10 % je potřeba zhruba 3 100 balíčků, pro konkrétní kartu desítky tisíc. Statistiky se proto ukážou až nad prahem a s intervalem spolehlivosti. [Rozbor chyb v infografikách](https://elitefourum.com/t/how-to-fix-statistically-misleading-pull-rate-infographics/39279) · [Pull rates 30th Celebration](https://www.wargamer.com/pokemon-trading-card-game/30th-celebration-pull-rates)

**Padělky.** Průvodce odkazuje na ověřené volné zdroje. Radar upozorní na nabídku podezřele hluboko pod referencí. [Cardmarket – padělky](https://help.cardmarket.com/Counterfeits) · [Elite Fourum – rozpoznání padělků](https://www.elitefourum.com/t/is-my-pokemon-card-a-misprint-or-fake-guide-to-fake-cards/13268)

## Co do sběratelské verze nepatří

Stavba decků a meta, Pokémon GO, lore a obecné novinky zůstávají ve [vizi hubu](POKEMON-HUB-VIZE.md). NFT a online otevírání balíčků se nedělají vůbec. Pokelandia nikdy nedrží peníze uživatelů. Platby za karty jsou povolené jen přes nekustodiální escrow (stablecoin v chytrém kontraktu, klíč drží uživatel), jak popisuje [plán escrow](ESCROW-KRYPTO-PLAN.md) (rozhodnuto 23. 11. 2026).

## Data a licence

| Zdroj | Co dává | Podmínky | Zdarma | Při monetizaci |
|---|---|---|---|---|
| TCGdex | Katalog, `dexId`, ilustrátor, jazyky, ceny Cardmarket | Data MIT, cachovat | Ano | Ano, s uvedením zdroje |
| Obrázky karet | Náhled karty | Práva The Pokémon Company | Jen u konkrétní karty | Riziko, bez reklam u obrázků |
| Ceník Cardmarketu | Denní ceny ke stažení | Licence k dalšímu zobrazení neuvedena | Zatím přes TCGdex | Ověřit |
| Cardmarket API | Sklad a seznamy uživatele | Nové žádosti nepřijímá | Ne | Ne |
| TCGCSV | Ceny TCGplayer | Ověřit podmínky | Ano | Ověřit |
| Cardpeak | České nabídky | Ověřit souhlas | Ano | Ověřit |
| PSA Public API | Certifikát podle čísla | Token jen na serveru, denní limit dokumentace neuvádí | Ano | Ověřit |
| CardCorpus | Skener a index | Index CC BY 4.0, kód Apache 2.0, matcher licence DINOv3 | Ano | Ověřit DINOv3 |
| PokeAPI | Seznam druhů 1–1025 | Kód BSD-3, cachovat, sprity nepoužívat | Ano | Ano, bez spritů |
| ČNB | Kurzy | Veřejná data | Ano | Ano |

[TCGdex](https://tcgdex.dev/) · [Cardmarket API](https://help.cardmarket.com/en/cardmarket-api) · [Ceník Cardmarketu ke stažení](https://news.cardmarket.com/en/Magic/were-making-the-price-guide-and-product-catalogue-available-for-download) · [PokeAPI](https://pokeapi.co/docs/v2) · [CardCorpus licence](https://huggingface.co/cardcorpus/pokemon-card-scanner/blob/e12a4ac8586175af409694c3e58bd643c8ce68ee/LICENSE.md)

## Monetizace

Projekt je zatím zdarma. Pořadí od nejmenšího rizika:
1. affiliate odkazy na obchody a Cardmarket;
2. dobrovolné příspěvky na provoz;
3. předplatné jen za doplňky bez obsahu Pokémon, například pokročilou analytiku, více hlídačů nebo prioritní upozornění.

Evidence, export, skener a základní hlídač zůstanou zdarma. Placený přístup k obsahu Pokémon, reklamy u obrázků karet, NFT a online otevírání balíčků se nedělají.

Všechny varianty, propočet a doporučené pořadí jsou v [rozboru monetizace](MONETIZACE.md).

## Značka a právní rámec

The Pokémon Company zasahuje hlavně tam, kde se vybírají peníze nebo je projekt mediálně viditelný. Aplikace proto uvádí, že je neoficiální a bez vazby na Nintendo a The Pokémon Company. Nepoužívá loga ani oficiální artwork a nezveřejňuje úniky. Před vydáním v obchodech a před monetizací je potřeba rozhodnout o názvu „Pokelandia“. App Store pravidlo 5.2.1 řeší duševní vlastnictví třetích stran. [Bývalý právník TPC o zásazích](https://videogameschronicle.com/news/former-pokemon-lawyer-says-fundraising-and-press-coverage-lead-to-fan-project-takedowns) · [App Store Review Guidelines](https://developer.apple.com/app-store/review/guidelines/#intellectual-property)

## Otevřená rozhodnutí

- Pořadí P4 a P10: osobní sbírání, nebo JP a evropské jazyky dřív.
- Zda nabízet serverový skener. Fotka by opustila prohlížeč.
- Souhlas Cardpeaku a podmínky TCGCSV.
- Název a značka před vydáním v obchodech.
- Moderace výměn a hodnocení.
