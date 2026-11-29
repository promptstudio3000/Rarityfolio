# POKEMON-COLLECTOR — plán pro agenta na VPS

**Cíl.** Připrav na potvrzeném VPS lokální archiv katalogu a obrázků fyzických Pokémon TCG karet. Začni nejnovějšími sadami. Každý trvale uložený náhled musí mít nejvýš **50 000 bajtů**. Připrav samostatný balík skeneru CardCorpus pro vývojáře a ověř, že výsledek skenování lze spojit s lokálním katalogem. Tohle je zadání pro budoucí běh agenta.

## 1. Připrav cílové úložiště

1. Použij VPS a SSH přístup uvedené v konfiguraci projektu nebo předané uživatelem. Pokud cílový host nelze jednoznačně určit, vyžádej si jeho SSH alias a cílovou cestu. Pokud cesta v projektu chybí, použij `/srv/pokemon-collector` s existujícím oprávněním, případně zapisovatelný adresář v domově pracovního účtu. Zapiš skutečnou absolutní cestu do závěrečného předání.
2. Na VPS ověř přístup k GitHubu, Hugging Face, CardCorpusu a záložnímu zdroji TCGdex. Zkontroluj volné místo, inody a dostupný Python 3.10+ s podporou kódování WebP v Pillow nebo libvips. Použij stávající prostředí projektu nebo oddělené virtuální prostředí pracovního účtu.
3. Udržuj pracovní adresář i výsledky na stejném svazku. Pro dlouhý běh použij existujícího správce úloh nebo `tmux` a log na disku. Před zahájením práce reportuj zvolenou cestu, volnou kapacitu a plánovaný rozsah první dávky.

| Cesta pod kořenem | Obsah |
| --- | --- |
| `sources/cardcorpus/<release>/` | ZIP, původní JSON, kontrolní součty a licence |
| `sources/sets/<source>/<set-id>/` | Zdrojové odpovědi použité pro doplnění a kontrolu sady |
| `scanner/<hf-commit>/` | Modely, referenční index, nastavení a licence |
| `thumbs/sha256/<prefix>/<sha256>.webp` | Náhledy uložené jednou podle SHA-256 výstupu |
| `state/import.sqlite` | Úlohy, pokusy, mapování ID a výsledky ověření |
| `releases/<run-id>/`, `current` | Ověřený katalog pro aplikaci a odkaz na poslední použitelnou verzi |
| `reports/<run-id>/`, `staging/` | Výsledky kontrol a dočasně rozpracované soubory |

Před historickým doplněním přepočítej rozpočet podle naměřené průměrné velikosti, režie malých souborů a počtu unikátních náhledů. Pro základní snapshot vychází strop **3,36 GB** při jednom obrázku na každou z 67 243 karet, nebo **5,31 GB** při jednom obrázku na každou ze 106 101 variant. Jsou to dva samostatné scénáře. Připočti katalog, modely, dočasná data a případné samostatné obrázky jazykových tisků.

## 2. Stáhni a ověř katalog CardCorpus

- Na VPS stáhni release **2026-11-12**, soubor `cardcorpus-dataset-2026-11-12.zip` a jeho `SHA256SUMS`. Ověř SHA-256 ZIPu podle vydavatele, rozbal do stagingu a validuj JSON podle schémat z `v1/index.json`. Vydavatel uvádí 916 sad, 67 243 karet a 106 101 variant. Ověř počty po importu základního snapshotu a odděleně vykazuj doplněná data.
- Z `v1/sets.json` a detailů sad načti původní adresy tisků, pořadová čísla, varianty a vazby mezi jazykovými tisky. Využij `v1/moved.json` pro přesměrovaná ID. Zdrojové identifikátory ponech beze změny. U čísla karty uchovej původní zápis s nulami a prefixy, vedle něj můžeš držet normalizovanou hodnotu pro porovnání.
- Archiv obsahuje metadata. Identifikátory obrázků převeď na URL pravidly z `pictures` v `v1/index.json`. Novější sady a opravy ověř v živém katalogu CardCorpus. U každého doplnění ulož kopii použité odpovědi, čas načtení, URL a SHA-256.

[Release a kontrolní součty](https://github.com/cardcorpus/pokemon-card-dataset/releases/tag/2026-11-12) · [Struktura katalogu](https://github.com/cardcorpus/pokemon-card-dataset) · [Živý index](https://cardcorpus.com/v1/index.json)

## 3. Připrav skener pro vývojáře

- Stáhni balík `cardcorpus/pokemon-card-scanner` z Hugging Face, revizi `e12a4ac8586175af409694c3e58bd643c8ce68ee`. Vydání z **21. 11. 2026** má přibližně **368 MB referenčních dat** a **572 MB celkem**. Do stejné verze patří `index/`, `models/` a `pipeline.json`. Přilož soubory s licencemi a README. Po stažení z kořene snapshotu ověř vydavatelův `SHA256SUMS`.
- Připni konkrétní kompatibilní commit Python balíku ze skenerového repozitáře. Načti lokální snapshot přes `Scanner.load(cesta)`. Na známé fotce z příkladů ověř očekávané výsledky. Doplň test na známé kartě z Delta Reign, pokud je k dispozici fotka s ověřeným číslem. Ulož výstupní JSON a čas běhu na VPS. Zaznamenej případné požadavky ověřovače tisku na referenční obrázky ze sítě.
- Klíč pro napojení je `cards[].candidates[].print` a případně `variant`. Porovnej adresy z referenčního indexu s lokálním katalogem. Seznam nespárovaných ID doplň ze živého katalogu nebo vykazuj zvlášť. U skenerové ukázky musí alespoň očekávaný známý tisk projít až k lokálním metadatům a náhledu, pokud je tento náhled součástí stažené dávky.
- Vývojáři předej cestu ke snapshotu, commit skeneru i Hubu, příkaz pro ověřenou ukázku a klíč pro spojení s katalogem. V aplikaci zobraz jednotlivé kandidáty a jejich jistotu. Pro nové sety mimo ověřené pokrytí nabídni kontrolu kandidáta uživatelem.
- Uchovej atribuci CardCorpus. Index a katalog jsou pod CC BY 4.0, kód skeneru pod Apache 2.0 a matcher pod licencí DINOv3. Při kopírování či distribuci modelu vycházej z licencí konkrétních souborů. Obrázky karet mají podle upstreamu samostatné podmínky. Archiv ukládej soukromě a před veřejným zpřístupněním ověř oprávnění pro konkrétní zdroj.

[Python skener](https://github.com/cardcorpus/pokemon-card-scanner) · [Připnutá revize skeneru](https://huggingface.co/cardcorpus/pokemon-card-scanner/commit/e12a4ac8586175af409694c3e58bd643c8ce68ee) · [Rozpis licencí](https://huggingface.co/cardcorpus/pokemon-card-scanner/blob/e12a4ac8586175af409694c3e58bd643c8ce68ee/LICENSE.md)

## 4. Začni nejnovějšími sadami

1. **Pilot — Delta Reign EN.** Vydáno 6. 11. 2026. Ověř **141 číslovaných karet 001–141** v hlavním setu a čísla nad základním rozsahem 103. Otestuj mimo jiné rozdílné karty Mega Rayquaza ex 084/103, 138/103 a 141/103. Foil a jiné varianty počítej samostatně. Promo karty zařaď podle jejich vlastního setu a zdrojového ID. Identifikátory mezi providery ověř podle skutečných katalogů. Oficiální cesta Pokémon používá `me06`.
2. **První dávka.** Po pilotu pokračuj dalšími aktuálně vydanými fyzickými sadami EN i JP, pro každý jazyk od nejnovějších podle data skutečného vydání sady. Zařaď 30th Celebration jako jednu z prioritních anglických sad. Classic Collection eviduj jako samostatnou podsadu podle zdrojových identifikátorů. Japonská vydání páruj přes vazby v katalogu a drž jejich vlastní data, sety a čísla.
3. **Historické doplnění.** Po ověření první dávky pokračuj zpětně po sadách a rozšiř pokrytí o další jazykové katalogy podle dostupnosti zdrojů. Pro každý jazyk a sadu eviduj pokrytí zvlášť. Metadata všech známých variant zachovej. K variantě přiřaď vlastní fotografii jen s ověřeným zdrojovým přiřazením. Sdílený obrázek základního tisku označ v katalogu.
4. Pro obrázky použij nejdřív zdokumentované URL CardCorpusu. Pokud konkrétní obrázek chybí, ověř přesné přiřazení v TCGdex podle jazyka, sady a čísla a případně použij jeho soubor `low.webp` podle dokumentace. Při sporné shodě odlož položku k ruční kontrole. Jazyk, zdroj a případný fallback eviduj u každého souboru.

[Delta Reign a datum vydání](https://www.pokemon.com/uk/news/the-pokemon-tcg-mega-evolution-delta-reign-expansion-is-available-now) · [Oficiální karta 141/103](https://www.pokemon.com/us/pokemon-tcg/pokemon-cards/series/me06/141/) · [Checklist Delta Reign](https://www.pokemon.com/static-assets/content-assets/cms2-de-de/pdf/trading-card-game/checklist/dlr_web_cardlist_de.pdf) · [30th Celebration](https://pokemon.gamespress.com/MEDIA-ALERT-Pokemon-Trading-Card-Game-30th-Celebration-Expansion-Launc) · [Obrázky TCGdex](https://tcgdex.dev/assets)

## 5. Stahuj s možností obnovení

- Začni se dvěma souběžnými přenosy a nejvýš jedním novým požadavkem za sekundu na zdroj, případně s nižším limitem zdroje. Použij síťové timeouty, při 429 respektuj `Retry-After` a při dočasných chybách nastav omezené opakování s prodlevou. Rozlišuj dočasnou chybu, chybějící obrázek, chybný formát a položku k ruční kontrole.
- Každou úlohu identifikuj podle zdrojového obrázku a verze nastavení komprese. Stahuj do dočasného souboru, dekóduj obrázek a vytvoř WebP se zachovanými proporcemi bez ořezu. Začni přibližně na šířce 480 px a kvalitě 82 bez zvětšování zdroje. Pro dosažení limitu nejprve postupně sniž kvalitu k 65, potom sniž šířku a opakuj. V pilotu zkontroluj čitelnost čísla na různých kartách včetně tmavých a detailních ilustrací. Nastavený spodní práh čitelnosti a výjimky zapiš do reportu.
- Měř skutečnou velikost souboru. Před uložením ověř jeho dekódovatelnost, WebP formát a **0 < velikost ≤ 50 000 bajtů**. Podle SHA-256 odstraň duplicitní obsah a zachovej samostatné mapování všech tisků a variant. Ověřený soubor přejmenuj atomicky na jeho finální cestu a potom v SQLite potvrď stav. Při opakování ověř nalezený soubor před jeho znovupoužitím. U obrázků s novým zdrojovým obsahem použij nové mapování bez přepsání sdíleného souboru.
- Aplikaci předej záznamy s CardCorpus ID, případným variant ID, jazykem, setem, originálním číslem, cestou k WebP, URL zdroje, velikostí, rozměry, SHA-256 a stavem pokrytí. Verzi katalogu připrav vedle stávající a odkaz `current` přepni atomicky po ověření. Repo používej pro importní kód a konfiguraci. Binární data ukládej do datového adresáře VPS.

## 6. Podmínky převzetí

- **Pilot:** 141 jedinečných číslovaných karet ve zdrojově ověřeném manifestu. Pro každou kartu existuje záznam s platným náhledem nebo přesným důvodem výpadku. Stav `complete` vyžaduje náhledy pro všechny očekávané karty.
- **Integrita:** každý uložený náhled jde otevřít, vejde se do 50 000 B a jeho SHA-256 odpovídá manifestu. Každá cesta v manifestu míří na existující soubor. Kontroluj i čísla se shodným názvem a oddělené jazykové tisky.
- **Obnova:** přeruš pilotní běh a zopakuj ho. Hotové obrázky se znovu nestáhnou a nevzniknou duplicity. Ověř také opakovaný import ve chvíli, kdy první běh doběhl.
- **Skener:** ověřené součty, konkrétní revize, výstup vzorového skenu a doložené spojení na lokální katalog. Vyzkoušej načtení z uložené cesty pod účtem, který bude skener používat.
- **Předání:** uveď cílovou cestu na VPS, verze dat, příkaz pro další běh a tabulku po sadách a jazycích. Pro každou sadu vykazuj očekávané karty, načtené tisky, evidované varianty, platné náhledy, chybějící položky a důvod. Přilož největší náhled v bajtech, celkovou spotřebu a umístění logu. Plán další dávky odvoď ze skutečného pokrytí.
