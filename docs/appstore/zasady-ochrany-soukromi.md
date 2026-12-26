# Zásady ochrany osobních údajů – Rarityfolio

> KONCEPT. Před zveřejněním doplnit údaje v hranatých závorkách a nechat zkontrolovat. Text popisuje stav kódu
> k 29. 11. 2026 s vypnutým escrow (viz plan-kodu.md).

Účinnost od: [datum vydání]

## 1. Kdo údaje zpracovává

Správcem je Promptstudio3000 s.r.o., [IČO, adresa] („my“). Kontakt pro otázky k ochraně údajů: [e-mail podpory].

## 2. Jaké údaje zpracováváme a proč

| Údaje | Účel | Právní základ (GDPR) |
|---|---|---|
| Přezdívka, heslo (uložené jen jako hash), jazyk, datum registrace | Vedení účtu a přihlášení | plnění smlouvy |
| Přihlašovací relace (token v cookie) | Udržení přihlášení | plnění smlouvy |
| Sbírka: karty, kusy, alba, poznámky, cíle, wishlist, hlídané ceny, otevřená balení, hodnota sbírky v čase | Hlavní funkce aplikace | plnění smlouvy |
| Fotky karet a kusů, které nahraješ (sken, grading, fotky kusů, videa) | Rozpoznání karty, hodnocení stavu, tvoje fotogalerie | plnění smlouvy; u AI zpracování souhlas |
| Importované soubory a odkazy na profily v jiných aplikacích (např. Collectr) | Převod sbírky | plnění smlouvy |
| Veřejný profil: bio, rok začátku sbírání, zvýrazněné karty, vystavená alba | Zobrazení profilu ostatním, jen pokud ho zapneš | souhlas (nastavení profilu) |
| Region pro výměny (město nebo oblast, kterou zadáš) a zda měníš osobně nebo poštou | Nabídky sběratelů z okolí | plnění smlouvy |
| Nabídky, poptávky, návrhy výměn, čísla zásilek a hodnocení obchodů | Market a výměny mezi uživateli | plnění smlouvy |
| Push odběr (technický identifikátor zařízení) a záznam odeslaných upozornění | Upozornění na ceny a výměny | souhlas (povolení notifikací) |
| Souhlas se sdílením statistik balení | Anonymní statistiky pull rates | souhlas |
| Hlášení obsahu a blokace uživatelů | Bezpečnost Marketu | oprávněný zájem |
| Technické logy serveru (IP adresa, čas, požadavek) | Provoz a ochrana proti zneužití | oprávněný zájem; mažeme po [30] dnech |

Nepoužíváme reklamní identifikátory, nesledujeme tě napříč aplikacemi ani weby a údaje neprodáváme.
Přesnou polohu zařízení nezískáváme. Funkce „V muzeu“ ji po tvém povolení přečte jen v zařízení,
najde podle ní muzea v okolí a nikam ji neposílá ani neukládá. Region zadáváš ručně.

## 3. Komu údaje předáváme

- **Ollama (Ollama Inc., USA)**: jen pokud k tomu dáš souhlas, posíláme fotku karty nebo text importu k
  rozpoznání a k hodnocení stavu. Přezdívku ani jiné údaje účtu neposíláme. [Doplnit dobu uchování podle
  podmínek Ollama a mechanismus předání mimo EU.]
- **Hosting**: [poskytovatel serveru, země] jako zpracovatel.
- **Apple**: doručení push upozornění (APNs).
- **Vyhledání podle čárového kódu nebo ISBN** (když stiskneš „Doplnit podle…“, nebo když kód přečte
  kamera v Přidat; kód se čte v zařízení a odchází jen ten přečtený): kód knihy posíláme do
  Open Library (Internet Archive, USA), kód hudebního nosiče do MusicBrainz (MetaBrainz Foundation, USA). Když
  server MusicBrainz neodpoví, zeptá se ho přímo tvoje zařízení, takže MusicBrainz uvidí tvou IP adresu. Obal
  desky se načítá z Cover Art Archive stejným způsobem. Když Open Library knihu nezná, zeptá se server
  národní knihovny podle začátku ISBN (978-3 Deutsche Nationalbibliothek, Německo; 978-2 a 979-10 Bibliothèque
  nationale de France, Francie; 978-83 Biblioteka Narodowa, Polsko) a potom Google Books (Google, USA). Posíláme jen samotný kód, nic z tvého účtu.
- **Hledání podle názvu**: v mincích, v LEGO a ve viděných dílech hledáme při psaní jen ve vlastní kopii
  katalogu, takže nic neodchází. V knihách, hudbě, hrách, filmech a přírodě se cizí katalog zeptáme, až hledání potvrdíš (Enter nebo
  „Hledat v katalogu“): hledaný text pošle server do Open Library, MusicBrainz, IGDB nebo Wikidat,
  iNaturalistu a GBIF, nic z tvého účtu. Když MusicBrainz serveru neodpoví, zeptá se ho přímo tvoje zařízení.
  Obrázky u výsledků (obálka knihy z Open Library, obal desky z Cover Art Archive, fotka druhu
  z iNaturalistu, set z Rebrickable, obraz z Wikimedia Commons) načítá tvoje zařízení přímo od zdroje, který
  tak uvidí tvou IP adresu. Stejně se načítají obrázky děl v sadách sbírky Viděná díla.
  Na Numistu se u mincí ptáme jen tlačítkem.
  U seriálu se server zeptá služby TVmaze na plakát, a to jen číslem seriálu z databáze IMDb. Plakát pak načítá
  tvoje zařízení přímo z TVmaze.
- **Spacesnaiper** (aplikace téhož provozovatele): když spustíš záznam 3D nebo videa, předá se název
  předmětu a hotový náhled se z jeho serveru stáhne k tvé položce.
- **Ostatní uživatelé**: vidí tvůj veřejný profil, nabídky a hodnocení, pokud je zveřejníš, a při výměně
  údaje potřebné k jejímu provedení.

Ceny a katalog stahujeme z veřejných zdrojů (Cardmarket, TCGplayer přes TCGCSV, TCGdex a další). Tvoje údaje
těmto zdrojům neposíláme. Odkazy na externí obchody otevírají jejich weby, kde platí jejich zásady.

## 4. Jak dlouho údaje uchováváme

Dokud máš účet. Po smazání účtu odstraníme údaje do [30] dnů i ze záloh. Obchody s jinými uživateli
anonymizujeme (druhé straně zůstane záznam bez tvé přezdívky). Hlášení obsahu uchováváme [12] měsíců.

## 5. Tvoje práva

Máš právo na přístup, opravu, výmaz, omezení zpracování, přenositelnost a námitku a právo odvolat souhlas.
V aplikaci můžeš sbírku exportovat (Sbírka → Import a export) a účet smazat (Profil → Nastavení → Smazat účet).
Ostatní žádosti posílej na [e-mail podpory]. Stížnost můžeš podat u Úřadu pro ochranu osobních údajů (uoou.cz).

## 6. Děti

Aplikace není určena dětem mladším 13 let. Pokud zjistíme, že účet patří dítěti mladšímu 13 let, smažeme ho.
[Ověřit věkovou hranici: v ČR je pro souhlas se službami informační společnosti 15 let.]

## 7. Změny

O podstatných změnách tě informujeme v aplikaci. Aktuální verze je vždy na
`https://rarityfolio.com/privacy`.
