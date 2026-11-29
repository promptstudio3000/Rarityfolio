# Rarityfolio pro iOS (Capacitor)

Aplikace pro iPhone a iPad je stejné webové UI z `public/`, zabalené do Capacitoru 8.
UI se nahrává z telefonu (žádné načítání webu z URL), data jdou na hostovaný server.

```
public/  ──ios/scripts/build-web.mjs──▶  ios/www  ──cap sync──▶  ios/App/App/public  ──Xcode──▶  .ipa
                    + ios/web/rarityfolio-native.js (napojení na server)
```

## Build na Macu

Potřeba: Xcode 16+, Node 22+ (v projektu Node 24), Apple ID v Xcode (Settings › Accounts).

```sh
npm install                # Capacitor je jen v devDependencies, server ho nepotřebuje
npm run ios:sync           # postaví ios/www a zkopíruje ho do Xcode projektu
npm run ios:open           # otevře ios/App/App.xcodeproj
```

V Xcode: target **App** › Signing & Capabilities › Team = tvůj tým, pak vyber iPhone nebo
simulátor a Run (⌘R). Balíčky Swift (capacitor-swift-pm) se stáhnou samy při prvním otevření,
CocoaPods nejsou potřeba.

Jiný server (třeba Mac v síti při vývoji):

```sh
RARITYFOLIO_API_BASE=http://192.168.1.20:8080 npm run ios:sync
```

Výchozí server je `https://rarityfolio.promptstudio3000.com`. Plain `http` jde jen pro adresy
v lokální síti (Info.plist má `NSAllowsLocalNetworking`, Apple to v obchodě povoluje).

## Co dělá `rarityfolio-native.js`

Načítá se jen v aplikaci, před všemi ostatními skripty, takže kód v `public/` zůstává stejný jako na webu.

- `fetch('/api/...')` posílá na server. Capacitor (`CapacitorHttp`) dělá požadavky nativně,
  takže přihlašovací cookie funguje a CORS se neřeší.
- Obrázky karet `/assets/card-fronts/` nejsou v balíčku (gigabajty), berou se ze serveru,
  včetně náhrady `.thumb.webp` za `.webp`.
- Obrázky z `/api/` (fotky ke gradingu) potřebují cookie, proto jdou přes fetch jako blob.

## Kamera

Skener používá `getUserMedia`, které WKWebView umí od iOS 14.3. Capacitor povolí přístup
webu a iOS se zeptá uživatele textem z `NSCameraUsageDescription` (česky a anglicky
v `App/App/*.lproj/InfoPlist.strings`). Výběr fotky z knihovny jde přes `<input type="file">`.

## Ikona a úvodní obrazovka

`node ios/scripts/make-icons.mjs [mark.svg]` vykreslí ikonu 1024 px (bez průhlednosti, jak chce Apple)
a launch obrázek 2732 px z `public/assets/mark.svg`. Až bude finální ikona pro obchod, stačí skript
pustit znovu s novým SVG. Potřebuje Playwright s Chromiem.

## Zatím nevyřešené (navazující PR)

- **Offline sbírka.** Service worker v aplikaci neběží (WKWebView s vlastním schématem ho nemá),
  takže offline katalog z `offline.js` (Cache API) tu nefunguje. Plán: sbírka uložená v telefonu
  (SQLite nebo IndexedDB) se synchronizací přes API, offline obrázky vlastních karet, Market jen online.
- **Odkazy ke sdílení** (`lot-scan.js`, `lot-view.js`, `v2-profile.js`) skládají URL z `location.origin`,
  v aplikaci by vyšlo `capacitor://localhost/...`. Potřeba společná funkce pro veřejnou adresu webu.
- **Stažení exportu** (`/api/v2/export?format=csv`) jako odkaz v aplikaci nic nestáhne. Potřeba
  stáhnout přes fetch a nabídnout sdílení (plugin `@capacitor/share` nebo `@capacitor/filesystem`).
- **Upozornění** (Web Push v `v2-calendar.js`) v aplikaci nejsou, později přes APNs (`@capacitor/push-notifications`).
- **Grading podle katalogového obrázku** (`v2-grade-centering.js` čte pixely obrázku karty):
  obrázek ze serveru „zašpiní“ canvas. Potřeba hlavička CORS na `/assets/card-fronts/` na serveru
  pro `capacitor://localhost`, nebo načítat přes blob.
