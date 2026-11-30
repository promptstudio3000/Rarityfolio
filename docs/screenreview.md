# Screenreview

Mini-aplikace na `/screenreview` (např. `https://rarityfolio.promptstudio3000.com/screenreview`) pro
procházení posledních snímků aplikace a psaní komentářů, které pak vlákna opraví.

- **Snímky** podle sbírky (Pokémon, Magic, Yu-Gi-Oh!, One Piece, Mince, vlastní sbírka, Společné), obrazovky a
  zařízení (Desktop 1440, Tablet 820, Mobil web 390, iPhone app, iPad app), světlý i tmavý režim.
- Výchozí pohled „Nejnovější ze všech sad“ ukáže u každé obrazovky poslední snímek z libovolné sady,
  takže webová sada a iOS sada se doplňují. Starší sady jsou ve výběru „Sada“.
- U snímku je route, rozměr, čas a nálezy měření (přetečení do strany, chyby v konzoli, malé dotykové cíle).
- **Komentáře** patří ke snímku (`sbírka/obrazovka/zařízení/režim`), takže zůstávají vidět i u novějších
  snímků téže obrazovky (s poznámkou „ke starší sadě“). Stav: otevřený, opraveno, neřešit.
- Klávesy v detailu: ←/→ další snímek, ⌘/Ctrl+Enter uloží komentář, Esc zavře. Odkaz `#shot=<klíč>` otevře přímo snímek.

## Přístup

Stránka i data jsou jen pro **přihlášeného admina** (tabulka `admins`) nebo pro skripty s hlavičkou
`Authorization: Bearer <RARITYFOLIO_SCREENREVIEW_TOKEN>`. Bez nastaveného tokenu (min. 24 znaků) jen admin.
Odpovědi mají `X-Robots-Tag: noindex`, obrázky jdou jen s přihlášením.

Na serveru token patří do `/etc/rarityfolio/secrets.env` (ne do repozitáře):

```sh
echo "RARITYFOLIO_SCREENREVIEW_TOKEN=$(openssl rand -hex 24)" | sudo tee -a /etc/rarityfolio/secrets.env
sudo systemctl restart rarityfolio
```

Data leží mimo databázi i release: `RARITYFOLIO_SCREENREVIEW_DIR`, jinak složka `screenreview` vedle
databáze (na serveru `/var/lib/rarityfolio/screenreview`): `runs/<sada>/manifest.json` + obrázky, `comments.json`.

## Nafocení webu (Playwright)

```sh
export RARITYFOLIO_SCREENREVIEW_TOKEN=…        # stejný jako na serveru
node scripts/screenreview-capture.mjs \
  --base=https://rarityfolio.promptstudio3000.com --login=<demo účet>:<heslo> \
  --upload=https://rarityfolio.promptstudio3000.com --label="po PR #44"
```

- Obrazovky se nepíšou ručně: skript projde boční menu každé sbírky na desktopu, takže nové obrazovky
  přibudou samy. Navíc stavy za kliknutím (`EXTRAS`): detail karty a edice, filtry, hledání, detail
  a nová položka, přepínač sbírek, menu na telefonu, přihlášení a registrace.
- Mince a vlastní sbírka se berou z účtu (první sbírka mincí a první vlastní). Snímky jsou v jazyce účtu;
  `--lang=en` přepne účet na dobu focení do angličtiny (i jazyk prohlížeče) a na konci vrátí původní jazyk.
  Stejná volba platí pro `screenreview-ios.mjs`.
- Volby: `--devices=desktop,tablet,mobile`, `--collections=pokemon,mtg,ygo,op,coins,custom,common`,
  `--dark=key|all|none` (výchozí `key`: tmavý jen u hlavních obrazovek), `--match=karta`, `--max-height=3`
  (výška snímku v násobcích obrazovky), `--out=…`. Bez `--upload` zůstane sada jen lokálně v `runtime/screenreview/<sada>`,
  nahrát jde i později: `node scripts/screenreview-upload.mjs runtime/screenreview/<sada> --to=https://…`.
- Celá sada (3 zařízení) trvá asi 10–15 minut.

## Nafocení iOS aplikace (simulátor na Macu)

Potřeba Xcode (`xcode-select` nastavený), `npm install` (Capacitor) a token.

```sh
node scripts/screenreview-ios.mjs --login=<demo účet>:<heslo> \
  --plan=https://rarityfolio.promptstudio3000.com --upload=https://rarityfolio.promptstudio3000.com
```

Skript postaví zkušební kopii aplikace s průvodcem `screenreview/ios-tour.js`, nainstaluje ji do
simulátoru (výchozí „iPhone 16 Pro“ a „iPad Air 13-inch (M3)“, jiné přes `--phone=` / `--tablet=`),
přepíná světlý/tmavý vzhled a fotí `xcrun simctl io screenshot`. Seznam obrazovek bere z poslední webové
sady na serveru (`--plan=`), nebo ze souboru `--plan=runtime/screenreview/<sada>/manifest.json`.
Na konci vrátí normální build (`ios/www`), průvodce v aplikaci pro obchod nikdy není.
Bez Macu jde průvodce vyzkoušet v Chromiu: `--simulate=http://localhost:4340`.

## Komentáře pro vlákna

- Export otevřených komentářů: `GET /screenreview/api/export` (Markdown) nebo `?format=json`,
  `?status=all|fixed|wontfix`, `?collection=mtg`. Každý komentář má id, route, zařízení a odkaz na obrázek.
- Po opravě: `POST /screenreview/api/comments/<id>` s `{"status":"fixed","note":"PR #…","author":"vlákno X"}`.

```sh
curl -s -H "Authorization: Bearer $RARITYFOLIO_SCREENREVIEW_TOKEN" https://rarityfolio.promptstudio3000.com/screenreview/api/export
```

## API (pro skripty)

| Metoda a cesta | Co dělá |
|---|---|
| `GET api/runs`, `GET api/shots?run=latest\|<id>` | sady a snímky |
| `POST api/runs` `{id, source, label, commit, base}` | založí sadu |
| `PUT api/runs/<id>/files/<device>/<file>.jpg\|png` | nahraje obrázek (max. 15 MB) |
| `POST api/runs/<id>/shots` `{shots:[…]}` | zapíše snímky sady (stejný klíč = přepíše) |
| `POST api/runs/<id>/delete` | smaže sadu |
| `GET/POST api/comments`, `POST api/comments/<id>`, `POST api/comments/<id>/delete` | komentáře |
| `GET api/export` | export komentářů |
