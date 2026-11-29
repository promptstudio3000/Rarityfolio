# Vývoj

## Spuštění

```sh
npm start                       # http://127.0.0.1:4173, databáze runtime/pokelandia.sqlite
PORT=4340 POKELANDIA_DB=/cesta/k/kopii.sqlite node server/main.mjs
```

Server nemá automatické načtení změn: po úpravě v `server/` ho restartuj. Úpravy v `public/` stačí znovu načíst v prohlížeči.

Proměnné prostředí: `PORT`, `HOST`, `POKELANDIA_DB`, `POKELANDIA_DATA`, `POKELANDIA_HTTPS`, `POKELANDIA_SCAN_SERVICE`, `POKELANDIA_SCAN_AI`, `POKELANDIA_GRADE_AI`, `OLLAMA_*`, `PSA_TOKEN`.

### Vývojová databáze se sbírkou

Na živou místní databázi nesahej. Udělej si kopii a přidej do ní relaci:

```sh
node -e "
const { DatabaseSync } = require('node:sqlite');
const { createHash, randomBytes } = require('node:crypto');
new DatabaseSync('runtime/pokelandia.sqlite', { readOnly: true }).exec(\"VACUUM INTO '/tmp/dev.sqlite'\");
const db = new DatabaseSync('/tmp/dev.sqlite');
const token = randomBytes(32).toString('hex');
db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'), 2, Math.floor(Date.now() / 1000) + 30 * 86400);
console.log(token);
"
```

Vypsaný token je hodnota cookie `poke_session` pro uživatele s ID 2. Prázdná cesta v `POKELANDIA_DB` založí novou databázi a při prvním startu do ní nahraje katalog a historii cen (trvá minuty a soubor naroste na stovky MB).

Cookies na `localhost` jsou společné pro všechny porty. Dva vývojové servery v jednom prohlížeči si proto přepisují relaci.

## Testy

```sh
npm test                                   # 203 testů, asi 12 s
PLAYWRIGHT_MODULE=/cesta/k/playwright CHROME_BIN=/cesta/k/chromu PLAYWRIGHT_CHANNEL=chromium node scripts/browser-check.mjs
node scripts/smoke-v2.mjs http://localhost:4340
```

`browser-check.mjs` si spouští vlastní server s prázdnou databází. Čeká na konkrétní české texty; když text v aplikaci změníš, uprav i test.

## Snímky všech obrazovek

```sh
PLAYWRIGHT_MODULE=/cesta/k/playwright CHROME_BIN=/cesta/k/chromu \
node scripts/wiki-screens.mjs --base=http://localhost:4340 --token=<poke_session> \
  --out=wiki/screenshots/<datum>-<popis> --card=swsh4-25 --set=swsh8 --handle=<jméno>
```

- Projde 41 obrazovek přihlášeného člena, přihlášení, registraci a veřejný profil na telefonu (390 × 844) a desktopu (1440 × 900), pět klíčových i v tmavém motivu.
- `--only=mobile|desktop` a `--match=<část názvu>` omezí běh, hodí se při ladění jedné obrazovky.
- Vedle snímků uloží `report.json`: vodorovný přetok, prvky mimo okno, dotykové cíle pod 32 px, oříznutý text, chyby konzole, odpovědi 4xx a čas do vykreslení. Skript na konci vypíše obrazovky s nálezem.
- Novou obrazovku přidej do pole `SCREENS` ve skriptu.

## Souběžná práce

Projekt není v Gitu a pracuje na něm víc relací najednou.

- Před větší úpravou zkontroluj čerstvě změněné soubory: `find . -mmin -15 -type f -not -path './public/assets/*' -not -path './runtime/*'`.
- Před zásahem do mnoha souborů ulož zálohu do `design/archiv/` (`tar -czf design/archiv/pred-<co>-<čas>.tar.gz --exclude=public/assets public server scripts tests deploy`).
- Ve sdílených souborech (`app.js`, `ui.js`, `app.css`, `v2.js`, `sw.js`, `server/v2/index.mjs`, `migrations.mjs`) dělej cílené úpravy, nepřepisuj celý soubor.
- Číslo cache v `sw.js` a čísla migrací si relace rozdělují předem.
- Nasazení na server řídí koordinační relace a schvaluje ho uživatel.

## Kam sáhnout

| Chci | Kde |
|---|---|
| přidat obrazovku | funkce vracející HTML + zápis do `views` (`app.js` nebo `v2.js`), záložka sekce v `navSections()` v `app.js` (panel má jen sekce, příbuzné obrazovky jsou záložky nahoře na stránce), případně `DETAIL` v `app.js` |
| přidat akci tlačítka | `action('nazev', …)` v HTML a větev ve `switch` v `app.js`, nebo záznam v `actions` modulu |
| přidat radu k obrazovce | `pageHead({ hint: ['klic', t('…', '…')] })` |
| změnit barvu, rozměr, pohyb | `tokens.css` |
| přidat API | `server/main.mjs` nebo `server/v2/routes.mjs` a příslušný modul; test v `tests/` |
| změnit schéma | nový číslovaný krok v `server/migrations.mjs` |
