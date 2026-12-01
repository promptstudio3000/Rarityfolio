# Plán implementace univerzálních sbírek RarityFolio

**Cíl vydání.** Nový uživatel si vybere LEGO a Navštívená místa, uloží z krabice číslo setu přes OCR a z telefonu zaznamená dvě návštěvy. Vybrané položky může vystavit pod vlastním odkazem a přijmout soukromou zprávu. Diskusi ostatních sběratelů najde na jednom místě pro každé téma. Následující návrh rozepisuje práci pro web, iOS a společný server podle [produktové strategie](./strategie-sberatelske-aplikace.md).

## 1. Kde začít v existujícím projektu

| Oblast | Dnešní vstupní bod v revizi 94dbb4b | Důsledek pro implementaci |
|---|---|---|
| První přihlášení | [public/app.js](../public/app.js), obsluha registrace a přihlášení kolem řádku 1519. [public/collections.js](../public/collections.js) spravuje přepínání sbírek. | Průvodce převodem nabídnout uvnitř karetní větve. Preference zájmů ukládat u účtu. Zachovat návrat do rozpracovaného importu a přímé odkazy. |
| Vlastní sbírky | [server/collections.mjs](../server/collections.mjs) ukládá sbírky a typovaná pole, normalizuje hodnoty a filtruje položky. [public/collections-views.js](../public/collections-views.js) obsahuje formuláře a výběr předvoleb. | Použít stávající vlastnictví, pole, album a fotky. Přidat oddělené vazby na témata, preference a návštěvy. Stávající soukromý vyhledávací dotaz zahrnuje i poznámky. Veřejný index musí mít svůj výslovný seznam polí. |
| Fotografie a přenos | [server/collections-media.mjs](../server/collections-media.mjs) má role přední/zadní/detail/dokument, kontrolu vlastníka, odstraňování metadat a kvótu. [ios/web/rarityfolio-offline.js](../ios/web/rarityfolio-offline.js) má frontu pro vybrané karetní operace. | Navrhnout společnou smlouvu synchronizace pro web/iOS a stabilní ID každé návštěvy, položky i přílohy. Veřejná fotografie bude vždy výslovně vybraná odvozenina. |
| Rozpoznávání | [public/scan-flow.js](../public/scan-flow.js) načítá místní Tesseract pro textové výřezy karet, v balíčku je anglický model. [public/barcode.js](../public/barcode.js) ověřuje kódy a ISBN. [public/sw.js](../public/sw.js) vynechává OCR z běžného offline cachování. | Znovu použít načítání OCR a validaci. Vlastní kolekce potřebují obecný výřez, kontrolu jednotlivých návrhů, plán jazykových balíků a ověření offline dostupnosti. |
| Prezentace a komunikace | [server/v2/profile.mjs](../server/v2/profile.mjs) generuje profil a náhledy odkazu. [server/v2/trades.mjs](../server/v2/trades.mjs) má karetní výlohy. [server/v2/safety.mjs](../server/v2/safety.mjs) má blokace, hlášení a moderování obchodních funkcí. | Využít existující UI a pravidla. Oddělit veřejnou výlohu sbírky od viditelnosti účtu, rozšířit druhy hlášení a doplnit ochranu hostovské schránky. |
| Souhlasy, změny a historie | [server/account.mjs](../server/account.mjs) řeší souhlas pro vybrané vzdálené AI služby a smazání účtu. [server/journal.mjs](../server/journal.mjs) eviduje změny a Undo. | Rozšířit účel souhlasu před odesláním vlastních výřezů, zapojit nové záznamy do výmazu. Deník návštěv se řadí podle návštěvy, audit podle okamžiku změny. |

## 2. Pořadí práce a odhad

Odhady představují člověkodny vývoje a průběžných testů zkušeného vývojáře nad současným repozitářem. Jde o první odhad, který závisí hlavně na offline režimu webu/iOS, kvalitě OCR na skutečných fotkách a distribučním kanálu plateb. Čekání na uživatele či schválení mobilního vydání do něj nevstupuje.

| Etapa | Závisí na | Odhad | Co převezme uživatel |
|---|---|---:|---|
| A. Soukromá data a spolehlivý zápis | Dnešní vlastní sbírky | 3–5 dní | Export pro sdílení respektuje volbu soukromí. Opakování uploadu nevytvoří druhý předmět. |
| B. Témata a první přihlášení | Může začít vedle A | 4–7 dní | Vícenásobný výběr zájmů, vlastní téma, úprava výběru a správný návrat existujícího účtu. |
| C. OCR pro vlastní sbírky | A a výběr typu z B | 5–9 dní | Na webu a iOS přejdu od fotky etikety k potvrzeným polím. Ruční zápis funguje i při nečitelném textu. |
| D. Navštívená místa | A, B | 8–14 dní | Vlastní podkategorie, opakované návštěvy, GPS, fotky, časová osa, mapa, filtrace a offline koncepty. |
| E. Editor výlohy a publikace | A, B | 6–10 dní | Majitel vystaví výběr pod vlastním názvem a adresou, zobrazí mobilní i desktopový náhled, odkaz odvolá. Mapová varianta potřebuje D. |
| F. Kontakt a diskuse | Kontakt po E, fórum po B | 7–12 dní | Host může oslovit majitele. Každé téma má hlavní seznam vláken, fulltext a volitelný region. Obě plochy jsou moderovatelné. |
| G. Plus a měřená vzdálená AI | C a naměřené náklady, hotové účetní vazby daného kanálu | 5–9 dní | Předplatné, příděl, zůstatek, zastavení placených úloh po vyčerpání a volitelný jednorázový nákup. |
| H. Průchod napříč aplikací a vydání | Postupně s každou větví, závěrem po A–G | 3–6 dní | Ověřená migrace, dostupnost, skutečná zařízení, soukromí výstupů a návrat k předchozímu chování. |

Celý rozsah vychází na **41–72 člověkodnů**. První samostatně dodávatelný balík **A + B + C** je 12–21 člověkodnů před závěrečným ověřením vydání. Etapy D a E mohou postupovat vedle sebe. Fórum lze zprovoznit ve zkušebním režimu už po B, aniž by čekalo na mapu nebo platby.

## 3. Funkční zadání po etapách

### A. Opravit export a opakování částečně úspěšného zápisu

Rozlišit úplný export pro vlastníka a soubor určený k předání. U druhého použít výslovný seznam zveřejňovaných sloupců pro pevná i vlastní pole. Ukázat názvy sloupců a první řádky před stažením. Soukromé poznámky, pořizovací údaje, sériová čísla označená za soukromá a fyzické umístění prověřit v testovacích vzorcích.

Při prvním uložení vytvořit identifikátor operace na zařízení. Server v transakci uloží položku a vazbu na tento identifikátor. Při dalším pokusu vrátí původní ID. Klient si toto ID zapíše před nahráním fotek. Každá příloha má vlastní ID a stav přenosu. **Převzetí:** přerušit přenos druhé fotky, obnovit stránku, odeslat znovu, najít přesně jeden předmět a obě správné fotky.

### B. Přidat témata, preference a první výběr

Vytvořit stabilní identitu veřejného tématu, vazbu osobní sbírky na téma a preference uživatele s pořadím zájmů a stavem dokončení prvního výběru. Karty jednotlivých her připojit přes současné herní identifikátory. Předvolba osobní sbírky zůstává šablonou polí. Osobní podkategorie sama nezakládá fórum. Vytvoření vlastního veřejného tématu nabídne kontrolu podobných názvů a připojení k existujícímu.

Po prvním přihlášení zobrazit vícenásobný výběr se sjednoceným uložením. Opakovaný požadavek při výpadku nezaloží duplicitní sbírky. U starých účtů nabídnout témata odvozená z předvoleb, nejasné vazby ponechat k potvrzení. Data hosta převzatá při registraci zachovat. **Převzetí:** na telefonu zaškrtnout LEGO a místa, na počítači přidat mince, skrýt LEGO a obnovit je se stejnými položkami. Návrat přes odkaz na konkrétní kartu i výlohu skončí na zamýšleném místě.

### C. Rozšířit OCR na etikety a pole vlastních sbírek

Převzít pracovník Tesseractu, přidat plný snímek nebo ruční výřez, otočení a opakování. Uživatel může načíst fotku ze souboru při zamítnutí kamery. Nejprve knihy, LEGO a volný štítek. Rozpoznaný text předat mapování pro konkrétní typ pole, například ISBN s kontrolním součtem nebo číslo setu v kontextu LEGO. Bez vhodné vazby nabídnout doslovný text do poznámky. Shody v katalogu jsou další volitelný krok.

Uchovat pracovní návrh s původem, nabídnout změnu po jednotlivých polích, ručně opravenou hodnotu při dalším skenu chránit. První jazykové sady EN/CZ porovnat na skutečných obalech a štítcích. Na webu nabídnout stažení chybějícího balíku s uvedenou velikostí. Bez staženého balíku uložit původní koncept a dočíst text později. Na iOS změřit stejný postup a spotřebu paměti na zařízení.

**Převzetí:** na souboru například 30 se souhlasem pořízených snímků rozdělených mezi knihy, krabice a české štítky měřit přesnou shodu identifikátoru, opravy diakritiky, dobu do potvrzení a chování při odlesku nebo poškození. Navržený první cíl je 90 % přesných identifikátorů na předem označené čitelné části sady a nulový samovolný přepis vlastních polí. Nečitelný snímek musí umožnit další krok. Lokální OCR se do serverových AI kreditů nezapočítává.

### D. Zavést návštěvy, časovou osu, mapu a offline záznam

Zavést soukromé místo, jeho podkategorii a samostatnou návštěvu. Ukládat skutečný místní den návštěvy a případný čas s časovým pásmem, čas vytvoření záznamu, poznámku, fotky, volitelnou polohu a přesnost. Pole specifická pro podkategorii rozlišit podle toho, zda patří místu nebo návštěvě. Nadmořská výška patří k hoře, sněhové podmínky k danému dni. Vlastní názvy typů přejmenovat bez ztráty historie.

Časová osa a mapa sdílejí parametry filtrů a vracejí počet návštěv i počet různých míst. Místo blízko GPS lze nabídnout jako návrh, sloučení potvrzuje uživatel. Pro offline zápis ukládat koncept a přílohy do perzistentní fronty oddělené podle účtu, i při chybě mapových dlaždic. Při změnách na více zařízeních použít verzi záznamu a zobrazit konflikt před nahrazením poznámky. V pilotu zvolit poskytovatele map s odpovídajícím rozpočtem a pravidly pro dlaždice. Stažení mapy oblasti je samostatná pozdější funkce.

**Převzetí:** dvě návštěvy téhož skiareálu v různých dnech, jedna bez signálu. Zavřít aplikaci během nahrávání, otevřít, obnovit připojení. Výsledkem je jeden bod, dvě návštěvy a správné přílohy. Opakovat s restaurací stejného jména na jiné adrese, změnou pásma a místem bez GPS. Výsledek časového filtru se shoduje na mapě i ose pro všechny záznamy s polohou.

### E. Oddělit veřejnou výlohu od soukromé evidence

Na serveru vytvořit verzi publikace. Obsahuje vybrané záznamy a pole, vybrané odvozeniny fotek, úroveň veřejné polohy, vzhled a veřejný podpis. Nastavení soukromé sbírky slouží jako zdroj při sestavení návrhu. Prohlížeč návštěvníka obdrží pouze publikovaná data. Editor i tlačítko náhledu používají stejný výstupní formát. Uživatel si může upravit čitelnou veřejnou adresu. Kolizi názvu vyřešit po kontrole dostupnosti, interní identita zůstává stálá. U výlohy jen s odkazem zachovat neodhadnutelnou část adresy.

Umožnit obálku, popis, paletu, rozvržení, pořadí a pole na kartičkách. Vlastní pojmenované pohledy navázat na konkrétní zveřejněnou množinu. Přímý detail položky, obrázky, metadata pro náhled odkazu, hledání i mapa kontrolují stejnou viditelnost. Odvolání zneplatní i dřívější adresy odvozených médií, odstraní obsah z adresáře a vyčistí řízené cache. U zpřísnění soukromí nebo smazání uplatnit omezení ihned i na starší publikaci.

**Převzetí:** ve druhém prohlížeči bez přihlášení porovnat obsah s náhledem. Zkontrolovat jeden povolený snímek, polohu v režimu „oblast“ a dvě zakázaná textová pole v odpovědi serveru, fotometadatech i náhledu pro sociální sítě. Po zneveřejnění vyzkoušet starý odkaz na stránku i obrázek.

### F. Dvě samostatné funkce pro kontakt a fórum

**Soukromá schránka výlohy.** Přidat volitelný kontaktní formulář, pseudonym pro konkrétní konverzaci, text zprávy a stav žádosti. Majitel odpovídá uvnitř aplikace. Navržený hostovský režim po odeslání vydá neveřejný návratový odkaz. Odpověď je dostupná jen protistranám. Kdokoli získá návratový odkaz, může číst příslušnou konverzaci. Při vydání odkazu to jasně vysvětlit a nabídnout jeho zneplatnění. Přihlášený má místo uložení odkazu schránku. Začít textem, omezením četnosti, hlášením, odmítnutím a blokací. Nastavit dobu uchování a co se stane s konverzací při smazání účtu, samostatně od odvolání veřejné výlohy.

**Fórum tématu.** Jedno vlákno nese klíč hlavního tématu a volitelný region, každá odpověď odkazuje na vlákno. Vyhledávací index aktualizovat při založení, editaci, skrytí a smazání. Hledat v titulku, těle a odpovědích. Výsledek má úryvek a kotvu na shodu. Hodí se SQLite FTS5 s Unicode tokenizací. V lokální paměťové databázi projektu dotaz „lazne“ našel „Lázně“. Ověřit dostupnost FTS5 i na cílovém serveru. Zdroj pro rebuild indexu tvoří veřejné příspěvky. Oprávnění, blokace a moderace se uplatní i při výpisu výsledků. [SQLite FTS5](https://www.sqlite.org/fts5.html)

**Převzetí:** host odešle dotaz a dostane odpověď bez zpřístupnění e-mailu nebo účtových identifikátorů obou stran. Vypnutý kontakt zprávu nepřijme. Ve fóru slovo obsažené jen v odpovědi lze najít, region výsledek zúží, vypnutí filtru přidá i neoznačená vlákna. Soukromá zpráva se v indexu nikdy neobjeví. Skrytý příspěvek zmizí i z úryvků.

### G. Zavést Plus a samostatné účtování náročné AI

Nejprve měřit anonymizované agregované náklady na vzdálenou operaci podle typu, délky, výsledku a velikosti vstupu. Obsah fotek, štítků nebo soukromých zpráv není pro tuto metriku potřeba. Z nákladů všech pokusů a reálného čistého výnosu na placený účet určit příděl. Místní ceny pro pilot jsou 49 Kč a 1,99 € měsíčně. Ověřit dostupné cenové body v konkrétním prodejním kanálu před zveřejněním nabídky.

Server drží oprávnění k funkcím, období, zbývající kredity a záznam operací. Před spuštěním ukáže cenu úlohy, po souhlasu rezervuje kapacitu a vyúčtuje ji jednou po dodání použitelného návrhu. Chybnou úlohu nebo nulový výsledek uvolní, souběžné žádosti nepřečerpají rozpočet. Oddělit pravidelný příděl a dokoupené kredity. Dokoupení vždy vyžádá výslovné potvrzení. Pravidla platnosti zobrazit před nákupem. Při obnově nákupu, stornu nebo duplicitní zprávě poskytovatele zachovat konzistentní zůstatek.

**Převzetí:** účet bez kreditu může dál fotit, ručně upravovat, používat místní OCR a exportovat. Otestovat obnovení předplatného na druhém zařízení, selhání serveru po přijetí žádosti, opakovanou notifikaci o platbě, zrušení tarifu a práci s dříve uloženými daty. Konečný příděl, cenu nadlimitního balíčku a první platební kanál rozhodnout podle měření a připravenosti distribuce.

### H. Migrace, vydání a rozhodnutí o dalších investicích

Přidávat nové tabulky a volitelné vazby verzovanými migracemi SQLite. Na anonymizované kopii databáze ověřit počty sbírek, kusů, alb, fotek, soukromých polí a vlastnictví před migrací a po ní. Starý klient musí stále umět otevřít své stávající sbírky. Osobní záznamy se nemigrují do veřejného prostoru. Před vydáním ověřit obnovu zálohy i postup při vypnutí jednotlivých funkcí. Při vypnutí rozpracované funkce uchovat data a možnost dokončit či exportovat rozpracovaný zápis.

Po každé etapě ověřit web na desktopu, mobilní web a iOS včetně VoiceOver pro výběr zájmů, pole OCR a přepínače viditelnosti. Kritické cesty navíc zkusit s odmítnutou polohou nebo kamerou, bez signálu a po odhlášení na sdíleném zařízení. Zveřejnit nejprve soukromé zápisy a OCR, poté výlohy se schránkou a fórem. Platby otevřít po prokázaném přínosu a spočítané kapacitě.

## 4. Rozhodnutí, která může upravit pilot

| Otázka | Pracovní předpoklad | Kdy rozhodnout |
|---|---|---|
| Kdo může psát majiteli? | Majitel kontakt zapíná. Host dostane soukromý návratový odkaz, člen schránku. | Před vydáním F porovnat použitelnost návratu hosta, objem spamu a kapacitu moderování. |
| Kolik AI zahrnuje Plus a za kolik je další balíček? | Jeden běžný tarif do stanoveného stropu. Další kapacita pouze na vyžádání. | Po C na reprezentativních dávkách spočítat náklad na dodaný výsledek a bezpečný měsíční rozpočet. |
| Jaké další kategorie vydat? | První ověření zahrnuje existující karty, vlastní fyzické předměty a Navštívená místa s libovolnou podkategorií. | Podle úspěchu prvního zápisu, návratů, opakovaných oprav a poptávky. Přírodní nálezy přidat s evidencí určení a ochranou citlivé polohy. |
| Jaké inovace mají přijít další? | Fronta hromadného OCR, import z iCollect, převzetí prázdné šablony a srovnání fotografií návštěv. | Podle četnosti ručního přepisování, velikosti reálných importů a používání výloh. |
