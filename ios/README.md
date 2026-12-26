# Rarityfolio pro iOS (Capacitor)

Aplikace pro iPhone a iPad je stejné webové UI z `public/`, zabalené do Capacitoru 8.
UI se nahrává z telefonu (žádné načítání webu z URL), data jdou na hostovaný server.

```
public/  ──ios/scripts/build-web.mjs──▶  ios/www  ──cap sync──▶  ios/App/App/public  ──Xcode──▶  .ipa
                    + ios/web/rarityfolio-native.js (napojení na server)
```

## Build na Macu

Pro vydání používej aktuální stabilní Xcode a podporované SDK podle [požadavků Apple](https://developer.apple.com/support/upcoming-requirements/). Projekt používá Node 24. Přidej Apple ID v Xcode (Settings › Accounts). Viz [kontrolní seznam vydání](../docs/appstore/Rarityfolio-pred-vydanim.md).

```sh
npm install                # Capacitor je jen v devDependencies, server ho nepotřebuje
npm run ios:sync           # postaví ios/www a zkopíruje ho do Xcode projektu
npm run ios:open           # otevře ios/App/App.xcodeproj
```

Pro App Store po ověření ostrého webu použij příkaz `RARITYFOLIO_API_BASE=https://rarityfolio.com npm run ios:store`. Ten nejdřív spustí
`scripts/check-legal.mjs` a skončí chybou, dokud jsou v právních textech (`data/legal/`) poznámka
KONCEPT nebo zástupná pole v hranatých závorkách. Do finální verze se dostat nesmí.

V Xcode: target **App** › Signing & Capabilities › Team = tvůj tým, pak vyber iPhone nebo
simulátor a Run (⌘R). Balíčky Swift (capacitor-swift-pm) se stáhnou samy při prvním otevření,
CocoaPods nejsou potřeba.

Jiný server (třeba Mac v síti při vývoji):

```sh
RARITYFOLIO_API_BASE=http://192.168.1.20:8080 npm run ios:sync
```

Výchozí server pro betu je `https://rarityfolio.com`. Plain `http` jde jen pro adresy
v lokální síti (Info.plist má `NSAllowsLocalNetworking`, Apple to v obchodě povoluje).

## Co dělá `rarityfolio-native.js`

Načítá se jen v aplikaci, před všemi ostatními skripty, takže kód v `public/` zůstává stejný jako na webu.

- `fetch('/api/...')` posílá na server. Capacitor (`CapacitorHttp`) dělá požadavky nativně,
  takže přihlašovací cookie funguje a CORS se neřeší.
- Obrázky karet `/assets/card-fronts/` nejsou v balíčku (gigabajty), berou se ze serveru,
  včetně náhrady `.thumb.webp` za `.webp`.
- Obrázky z `/api/` (fotky ke gradingu) potřebují cookie, proto jdou přes fetch jako blob.

## Offline sbírka (`rarityfolio-offline.js`)

- Každé úspěšné čtení z API (GET, plus `POST start`, který otevírá relaci) se uloží v telefonu (IndexedDB).
  Bez připojení, nebo když server do 6 s neodpoví, se použije uložená kopie a nahoře se ukáže
  „Offline · uložená sbírka z …“. Jinak má vždy přednost čerstvá odpověď ze serveru.
- Po každém spuštění online se na pozadí obnoví 40 naposledy použitých obrazovek, aby byla kopie aktuální.
- Obrázky karet, které se zobrazily, se uloží (max. 4000) a offline se vezmou z telefonu.
- **Jen online:** Market, obchody, nabídky, eBay, PSA, skener a AI, push, import, hledání v celém katalogu.
  Ty se nikdy nevydávají ze staré kopie.
- **Úpravy offline:** počet kusů (`holding`), kusy a jejich fotky (`v2/copy`, `v2/copy-remove`,
  `v2/copy-photo`) a poznámka ke kartě (`note`) se bez připojení uloží do fronty v telefonu. Hned se
  promítnou do uložené karty (počet kusů, poznámka) a do počtu kusů v seznamech, štítek ukazuje
  „N změn čeká“. Po připojení se odešlou v pořadí, nový kus dostane od serveru skutečné ID (dočasné
  záporné ID se v dalších změnách přepíše). Co server odmítne, se zahodí a ukáže se „Nepodařilo se uložit: …“.
  Nic se neodešle dvakrát: po nejisté chybě (požadavek mohl dojít) se do fronty dá jen to, co jde
  bezpečně zopakovat (`holding` má klíč, poznámka a fotka se přepisují). Ostatní zápisy offline vrátí 503 `offline`.
- Při změně účtu, odhlášení, obnově hesla i zrušení účtu lze odeslání dokončit později zrušením akce.
  Dokud se změna účtu nepodaří, ani potvrzené zahození frontu nemaže. Nové záznamy ve frontě nesou
  ID původního účtu. Server při nesouladu vrátí 409 a telefon ponechá změnu ve frontě.
  Verze 4 přiřadí starším záznamům ID z uložené relace v3. Bez ID záznam na server neodešle.
- Kontrola v prohlížeči bez telefonu: `node ios/scripts/check-offline.cjs` (spustí server na dočasné
  databázi, postaví `ios/www` proti němu a projde online → offline se změnami → online a odeslání fronty). Potom znovu `npm run ios:sync`,
  protože kontrola nechá `ios/www` nastavené na localhost.

## Kamera

Skener používá `getUserMedia`, které WKWebView umí od iOS 14.3. Capacitor povolí přístup
webu a iOS se zeptá uživatele textem z `NSCameraUsageDescription` (česky a anglicky
v `App/App/*.lproj/InfoPlist.strings`). Výběr fotky z knihovny jde přes `<input type="file">`.

## Poloha

„V muzeu“ ve sbírce viděných děl čte polohu přes `navigator.geolocation`. iOS se zeptá textem
z `NSLocationWhenInUseUsageDescription` (ve všech osmi jazycích v `App/App/*.lproj/InfoPlist.strings`).
Poloha neopouští zařízení: muzea v okolí hledá aplikace sama v seznamu míst a názvů, který server
dává všem stejný (`public/art-near.js`, `GET v2/art/places`). Neodchází ani seznam nalezených muzeí,
protože z něj jde poloha odvodit: stav sad se stahuje pro celou sbírku najednou
(`GET v2/art/sets/started`). Žádný dotaz „V muzeu“ proto nesmí záviset na tom, kde člověk stojí;
server se o muzeu dozví, až když si člověk jeho sadu sám otevře.

## Ikona a úvodní obrazovka

`node ios/scripts/make-icons.mjs [mark.svg]` vykreslí ikonu 1024 px (bez průhlednosti, jak chce Apple)
a launch obrázek 2732 px z `public/assets/mark.svg`. Až bude finální ikona pro obchod, stačí skript
pustit znovu s novým SVG. Potřebuje Playwright s Chromiem.

## Zatím nevyřešené (navazující PR)

- **Odkazy ke sdílení** (`lot-scan.js`, `lot-view.js`, `v2-profile.js`) skládají URL z `location.origin`,
  v aplikaci by vyšlo `capacitor://localhost/...`. Potřeba společná funkce pro veřejnou adresu webu.
- **Stažení exportu** (`/api/v2/export?format=csv`) jako odkaz v aplikaci nic nestáhne. Potřeba
  stáhnout přes fetch a nabídnout sdílení (plugin `@capacitor/share` nebo `@capacitor/filesystem`).
- **Upozornění** (Web Push v `v2-calendar.js`) v aplikaci nejsou, později přes APNs (`@capacitor/push-notifications`).
- **Grading podle katalogového obrázku** (`v2-grade-centering.js` čte pixely obrázku karty):
  obrázek ze serveru „zašpiní“ canvas. Potřeba hlavička CORS na `/assets/card-fronts/` na serveru
  pro `capacitor://localhost`, nebo načítat přes blob.
