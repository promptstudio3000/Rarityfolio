# Skener Magic, Yu-Gi-Oh! a One Piece: měření OCR (30. 11. 2026)

Report s tabulkami a průzkumem hotových modelů: https://claude.ai/artifact/EreWVkU7WLLRj5omHBRkH5
Měřicí skripty a surové výsledky: projektová složka `skener-ocr/` (`mereni/`, `vysledky/`).

**Sada:** 239 karet (Magic 119 ve čtyřech obdobích, Yu-Gi-Oh! 60, One Piece 60) ze skenů Scryfall,
YGOPRODeck a oficiálního webu One Piece, 8 podmínek jako výřez z rámečku kamery 2560×1440 (ideál,
v rámečku, daleko, rozmazané, tma, odlesk/foil, kamera 1080p, nahraná fotka). Stejné pruhy
a Tesseract jako `public/scan-flow.js`, stejné čtečky jako `server/*-scan.mjs`.

**Karta určená sama, fotka přes rámeček (všech 239 karet):**

| Hra | Před | Po opravě | Určeno špatně po opravě |
| --- | --- | --- | --- |
| Magic | 13/119 (11 %) | 48/119 (40 %) | 0 |
| Magic od 2014 | 10/60 | 39/60 (65 %) | 0 |
| One Piece | 5/60 (8 %) | 41/60 (68 %) | 0 |
| Yu-Gi-Oh! | 0/60 | 0/60 (obrázky YGOPRODeck kód nemají; název ve výběru 45/60) | 0 |

**Opravy v této změně:**

- Režim fotky najde kartu detektorem (`scan-detect.js`) a narovná ji, než ji čte. Detektor nenajde kartu,
  která vyplňuje celý záběr, proto fotka dostane šedý okraj 35 %.
- Magic: kód edice slepený s jazykem a autorem („KTKENSAMBURLEY“), číslo s písmenem vzácnosti
  („R0315“, „117/332U“), útok/obrana „3/3“ už není číslo karty, karty 2003–2014 určí název + číslo,
  jediný tisk podle názvu jen u dlouhých názvů a ne u tokenů, front cards a základních zemí.
- One Piece: kód bez pomlčky a s nalepenými znaky („opo211469“), „P-001“ jen s pomlčkou, kód
  z fotky musí potvrdit název.
- Yu-Gi-Oh!: třetí pruh pod obrázkem s kódem, kód bez pomlčky („LOBEN001“), kód z fotky musí
  potvrdit název.

## Obrazová vrstva pro Magic (Tithies)

Model [tithies/card-scanner](https://huggingface.co/tithies/card-scanner) (Apache-2.0, revize
`2ee292bf`): detektor rohů karty, DINOv2-small embedding a index 104 897 tisků ze Scryfallu. Běží
ve skenovací službě (`deploy/scan-service/mtg_print.py`, endpoint `/mtg/match`, asi 0,5 s na CPU,
asi 300 MB paměti). `install.sh` modely stáhne a ověří sha256, `MTG_MODELS=0` vrstvu vypne.

Rozhodnutí (`server/scan-match.mjs`, `decideMtg`):

- tisk jistý, když má nejlepší shoda podobnost ≥ 0,82 a vede před dalším tiskem o ≥ 0,10;
- název jistý (≥ 0,72, náskok před dalším názvem ≥ 0,08): tisky toho názvu jdou jako `pool`
  do OCR na zařízení a číslo karty vybere tisk (`identifyMtg`, `hints.pool`). Když číslo
  nerozhodne, uživatel vybírá jen mezi tisky toho názvu;
- jinak skener pokračuje jako dřív (OCR).

Živé skenování a loty pro Magic dál nejsou (`live: false`), ty používají Pokémon detektor.

**Měření (stejné fotky, obrázek + OCR z PR #113):**

| Podmínka | Určeno samo | Špatně | Výběr se správným tiskem | Nic |
| --- | --- | --- | --- | --- |
| v rámečku | 86/119 (72 %) | 0 | 33 | 0 |
| daleko | 70/119 | 0 | 49 | 0 |
| rozmazané | 60/119 | 0 | 59 | 0 |
| tma | 52/119 | 0 | 64 | 3 |
| odlesk/foil | 52/119 | 0 | 65 | 2 |
| kamera 1080p | 65/119 | 0 | 54 | 0 |
| nahraná fotka | 69/119 | 0 | 50 | 0 |

Celkem 454/833 (55 %) určeno samo, 0 špatně, ve 829/833 je správný tisk mezi nabídnutými.
Čísla jsou optimistická: testovací fotky vznikly z obrázků, ze kterých je postavený index. Autoři
uvádějí na skutečných fotkách 98 % správný název a 76 % správný tisk. Prahy proto berou rezervu
a server loguje podobnosti (`scan-match mtg`), aby šly doladit na ostrém provozu.

## Obrazové galerie pro Yu-Gi-Oh! a One Piece

Stejný rozpoznávač (Tithies, DINOv2-small) proti galerii **našich vlastních katalogových obrázků**
(`public/assets/card-fronts/<hra>/`), `deploy/scan-service/gallery.py`:

- One Piece: klíč = kód karty (OP01-001), parallely sdílejí obrázek, takže tisk (parallel) se vybírá
  jako dosud.
- Yu-Gi-Oh!: klíč = passcode (artwork). Jeden artwork má mnoho tisků v různých setech, takže obrázek
  určí kartu a artwork a **kód sady přečtený OCR vybere tisk** (`identifyYgo`, `hints.pool`).
- Kartu ve fotce najde detektor Pokémon skeneru (CardCorpus), narovná ji a zkusí obě otočení.
- Galerie se staví na serveru (`galleries.sh`, poprvé asi půl hodiny, pak jen nové obrázky) a obnovuje
  se denně v 5:40 (`rarityfolio-scan-gallery.timer`); po změně se služba restartuje.

Rozhodnutí (`decideGallery`): obrázek jistý (≥ 0,80, náskok ≥ 0,10) s jednou kartou = jistá karta;
s více tisky = tisky do OCR; jinak název (≥ 0,72) nebo až 3 podobné názvy (sdílený zástupný obrázek)
= jejich karty do OCR a k výběru; jinak dál jen OCR.

**Měření** (galerie 2 966 OP a 14 175 YGO obrázků, 180 fotek každé hry v 7 podmínkách, narovnané QuadDet):

| Hra | Určeno samo | Špatně | Výběr se správným tiskem | Nic |
| --- | --- | --- | --- | --- |
| One Piece | 180/180 | 0 | 0 | 0 |
| Yu-Gi-Oh! | 37/180 (karty s jediným tiskem) | 0 | 143/143 | 0 |

U Yu-Gi-Oh! testovací obrázky nemají kód sady, takže výběr tisku podle čísla změřit nejde; na
skutečné kartě kód je a OCR z PR #113 ho čte. Čísla jsou optimistická: testovací fotky vznikly ze
stejných obrázků jako galerie. Server loguje podobnosti (`scan-match ygo|op`).
