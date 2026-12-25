# Licence zdrojů dat a obrázků

Ověřeno čtením stránek zdrojů 29. 11. 2026. U bodů „otevřené“ je třeba přečíst podmínky před vydáním.

## Shrnutí pro v1

Aplikace je zdarma, bez předplatného. Pak jsou Scryfall a Wizards v pořádku. Pokud jednou přibude předplatné
(In-App Purchase), nesmí zamykat katalog ani ceny Magicu, jen vlastní funkce (grading, upozornění, statistiky).

## Zdroje

### Scryfall – Magic: The Gathering (katalog, obrázky)
Zdroj: https://scryfall.com/docs/api
- Zdarma pro „vytváření dalšího Magic softwaru“, v rámci Fan Content Policy od Wizards.
- **Zákaz paywallu**: data nesmí být za platbou, předplatným ani povinnou registrací. Přístup musí jít
  anonymně nebo s bezplatným účtem.
- **Obrázky**: neořezávat ani nezakrývat copyright a jméno ilustrátora, nezkreslovat, neměnit barvy, nepřidávat
  vodoznak. U výřezu ilustrace (`art_crop`) uvést ilustrátora a copyright jinde na téže obrazovce.
- Nepoužívat logo ani název Scryfallu tak, aby to vypadalo jako partnerství. Data nepřebalovat a nepřeprodávat.
  Aplikace musí přinášet vlastní hodnotu.
- Cache aspoň 24 h, mezi dotazy na API 50–100 ms. CDN obrázků (`*.scryfall.io`) bez limitu.

### Wizards of the Coast – Fan Content Policy
Zdroj: https://company.wizards.com/en/legal/fancontentpolicy (verze 15. 11. 2017)
- Fan obsah musí být zdarma: žádná platba, předplatné ani povinná e-mailová registrace pro přístup. Reklama,
  sponzoring a dary jsou povolené. Fan obsah se nesmí prodávat.
- Povinný text, např. v O aplikaci a u Magic sekce: *„Rarityfolio is unofficial Fan Content permitted under the
  Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of
  the Coast. ©Wizards of the Coast LLC.“*
- Nepoužívat loga Wizards ani MTG a symboly many jako značku aplikace.
- Market s fyzickými kartami politika neřeší. Při rozšíření o placené funkce zvážit písemný souhlas.

### YGOPRODeck – Yu-Gi-Oh! (katalog, obrázky)
Zdroj: https://ygoprodeck.com/api-guide/
- API zdarma, limit 20 dotazů/s (překročení = blokace na 1 h). Data stáhnout a ukládat lokálně.
- **Obrázky nesmíme odkazovat přímo**. Každý stáhnout jednou a hostovat sami, jinak blokace IP.
- Obrázky a texty jsou © Konami / 4K Media. Web k nim nedává žádnou licenci a komerční použití neřeší.
  **Riziko**: obrázky Konami bez licence. Postupovat jako u Pokémona (neoficiální aplikace, žádné obrázky ve
  screenshotech obchodu).

### Cardmarket – ceny všech her
- Stránka Downloads (https://help.cardmarket.com/en/Downloads) nabízí jen loga a bannery. Loga nesmí naznačovat
  partnerství a bannery se nesmí měnit.
- **Otevřené**: podmínky pro denní ceníky a seznamy produktů (`downloads.s3.cardmarket.com`). Přečíst General
  Terms and Conditions a podmínky API, případně se zeptat podpory Cardmarketu.

### Pokémon – TCGdex, TCGCSV/TCGplayer
- Obrázky a názvy © Pokémon / Nintendo / Creatures / GAME FREAK. Bez licence, stejný model jako u Collectr nebo Dex.
- Apple u review někdy žádá doklad o právech (pravidlo 5.2.2). Proto: neutrální název a ikona, „neoficiální“
  v popisu, screenshoty pro obchod bez oficiálních ilustrací, disclaimer v O aplikaci.
- **Otevřené**: podmínky TCGdex (licence dat) a TCGCSV / TCGplayer API.

### Vlastní sbírky – knihy, hudba, 3D
- **Open Library** (ISBN a hledání podle názvu, `search.json`): data volně k užití, API bez klíče; žádají
  User-Agent a nízkou frekvenci dotazů, proto se ptáme až po potvrzení hledání a odpověď držíme 30 dní.
  Obálky jen odkazem podle čísla obálky (`covers.openlibrary.org/b/id/…`), neukládáme je.
- **Národní knihovna ČR** (české knihy podle ISBN): Česká národní bibliografie z otevřených dat knihovny
  (`aleph.nkp.cz/data/cnb.xml.gz`, licence CC0, obnova každé pondělí). Živé dotazy ze serveru knihovna
  odmítá, proto si `scripts/books-nkp.mjs` staví vlastní kopii podle ISBN (soubor vedle databáze, mimo
  zálohy; jde kdykoli postavit znovu). U položky uvádíme zdroj „NK ČR“ s odkazem na záznam. Obálky v datech nejsou.
- **Deutsche Nationalbibliothek** (ISBN 978-3, když knihu Open Library nezná; `services.dnb.de/sru/dnb`):
  rozhraní SRU zdarma a bez registrace, metadata pod CC0. Obálky nenabízí. Odpověď držíme 30 dní.
- **Bibliothèque nationale de France** (ISBN 978-2 a 979-10, když knihu Open Library nezná; `catalogue.bnf.fr/api/SRU`):
  rozhraní SRU zdarma a bez registrace, záznamy pod Licence Ouverte 2.0 (volné i pro komerční užití, s uvedením
  zdroje a data poslední aktualizace). U položky uvádíme zdroj „BnF“ s odkazem na záznam v katalogu knihovny.
  Název a logo knihovny jinak než jako uvedení zdroje nepoužíváme. Obálky nenabízí. Odpověď držíme 30 dní.
- **Biblioteka Narodowa** (Polsko; ISBN 978-83, když knihu Open Library nezná; `data.bn.org.pl`): rozhraní zdarma
  a bez registrace, knihovna data vydává jako „nieodpłatne i gotowe do ponownego wykorzystania“, licenci jménem
  neuvádí. U položky uvádíme zdroj „BN Polska“. Obálky nenabízí. Odpověď držíme 30 dní.
- **Obrázek z katalogu u položky** (obálka knihy, krabice setu): ukládá se jen odkaz na obrázek u zdroje
  (seznam povolených adres je v `server/collections.mjs`), nikdy soubor. Jakmile má položka vlastní fotku
  předmětu, ukazuje se ta.
- **MusicBrainz** (čárový kód nosiče a hledání podle názvu, až po potvrzení): základní data CC0. Limit 1 dotaz/s na IP, User-Agent s kontaktem
  (`Rarityfolio/1.0 ( https://rarityfolio.com )`). Obaly z **Cover Art Archive** mají licenci
  podle nahrávajícího, zobrazujeme je jen jako náhled s odkazem na zdroj, neukládáme je.
- **iNaturalist a GBIF** (hledání druhu podle názvu, až po potvrzení): náhled druhu z iNaturalistu ukazujeme
  jen u fotek s licencí CC0, CC BY nebo CC BY-SA (`OPEN_PHOTO` v `server/find.mjs`), s řádkem autora
  a odkazem na druh; fotky s licencí NC ani bez licence se nezobrazují a žádnou neukládáme. K nalezeným druhům
  si z jejich stránek na iNaturalistu bereme ještě čeleď (jméno, tedy fakt) a adresu článku Wikipedie v jazyce
  uživatele; text Wikipedie nepřebíráme, jen na něj odkazujeme.
- **IGDB a Wikidata** (hledání hry podle názvu, až po potvrzení): z Wikidat (CC0) bereme název, rok a popis.
- **Wikidata** (hledání filmu nebo seriálu podle názvu, až po potvrzení, `server/films-lookup.mjs`): bereme název,
  původní název, rok prvního uvedení, režii, žánr a délku (CC0) a odkaz na článek Wikipedie. Plakáty filmů nebereme
  (plakáty na Wikipedii nejsou volně k užití), z IMDb nic nečteme a TMDB nepoužíváme (komerční užití jen s licencí).
- **TVmaze** (plakát seriálu, `api.tvmaze.com`, bez klíče): na seriál se ptáme číslem IMDb, které drží Wikidata.
  Data TVmaze jsou pod CC BY-SA a smějí se užít i komerčně s uvedením TVmaze jako zdroje; obrázky dovoluje
  odkazovat přímo ze svého serveru (`static.tvmaze.com`). Bereme jen odkaz na plakát a adresu stránky seriálu,
  plakát neukládáme. U obrázku uvádíme „TVmaze“ s odkazem na stránku seriálu. Limit 20 dotazů za 10 s na IP.
- **Wikidata** (katalog viděných filmů, `data/film-catalog.json.gz` ze `scripts/film-catalog.mjs`): režiséři a
  jejich filmy, tvůrci seriálů, filmové série a vítězové hlavních cen jsou z Wikidat (CC0, bez klíče, stahuje se
  jen při sestavení katalogu). Katalog nemá žádné obrázky. Na IMDb jen odkazujeme číslem, které drží Wikidata
  (u seriálů), jeho data nečteme. Film, který katalog nezná, se po potvrzení hledá ve Wikidatech stejně jako
  u sbírky filmů na nosičích. Aplikace uvádí, že není aplikací žádného studia ani filmové databáze.
- **Rebrickable** (katalog LEGO setů, `data/lego-catalog.json.gz` ze `scripts/lego-catalog.mjs`): denní CSV ke
  stažení bez klíče, podmínky dovolují užití „for any purpose, including commercial“. Obrázky setů se smějí
  odkazovat; neukládáme je, zobrazují se z jejich CDN s odkazem na stránku setu. Čárové kódy Rebrickable nemá.
- **Wikidata a Wikimedia Commons** (katalog viděných děl, `data/art-catalog.json.gz` ze `scripts/art-catalog.mjs`):
  autoři, díla a muzea jsou z Wikidat (CC0, bez klíče, stahuje se jen při sestavení katalogu). Obrázky neukládáme,
  jen odkazujeme soubor na Wikimedia Commons ve standardní šířce náhledu; každý obrázek vede na stránku souboru
  s autorem a licencí a tu stránku si s obrázkem nese i položka sbírky. Pravidla zobrazení:
  - Obrázek ukazujeme jen u děl autorů, kteří zemřeli před více než 70 lety. Commons drží soubor, když je volný
    v USA a v zemi původu, což neplatí všude (americký obraz z roku 1925, nástěnná malba v Mexiku).
  - Obrazy a grafiky: reprodukce volného díla, fotografovi nevzniká vlastní právo.
  - Sochy: fotka je dílem fotografa. Při sestavení katalogu se z Commons načte jméno autora fotky a licence
    (`extmetadata`, 50 souborů na dotaz) a fotka se ukáže jen s licencí, která žádá nejvýš uvedení autora
    (CC BY, CC BY-SA, CC0, volné dílo). Jméno a licence stojí přímo u obrázku, v náhledu díla i u položky.
    Commons v poli autora u části souborů uvádí sochaře místo fotografa; tam jméno vynecháváme a u obrázku
    stojí licence s odkazem na stránku souboru, kde je autor fotky uveden.
    Fotky jen pod GFDL neukazujeme, protože ta žádá u obrázku celý text licence.
  Aplikace uvádí, že není aplikací žádného muzea.
- **three.js** a **Spark** (3D prohlížeč, `public/assets/3d`): MIT, licence přiložena.
- **Tithies card-scanner** (obrazové rozpoznání Magic, `deploy/scan-service/mtg_print.py`):
  https://huggingface.co/tithies/card-scanner, Apache-2.0. Běží jen na našem serveru, LICENSE leží u modelů
  (`install.sh`). Placené funkce dovoluje; index je postavený z obrázků Scryfallu, takže platí pravidla Scryfallu
  (rozpoznání karty nedávat za paywall podle počtu karet).

### Další (otevřené)
CardCorpus (skener), Lorcast (Lorcana), optcgapi (One Piece), data Flesh and Blood (GitHub bez licenčního souboru),
Wikidata (CC0, v pořádku), ČNB a ECB (veřejná data), Wikimedia Commons (licence podle souboru).

## Povinné texty v aplikaci (O aplikaci)

1. „Rarityfolio je neoficiální aplikace a nemá vazbu na The Pokémon Company, Nintendo, Wizards of the Coast,
   Konami ani další vydavatele. Ochranné známky a obrázky patří jejich vlastníkům.“
2. Text Fan Content Policy od Wizards (viz výše), jakmile bude Magic v aplikaci.
3. „Ceny: Cardmarket, TCGplayer. Katalog: TCGdex, Scryfall, YGOPRODeck.“ Jen textem, bez log.
4. U karet Magic jméno ilustrátora v detailu karty.
