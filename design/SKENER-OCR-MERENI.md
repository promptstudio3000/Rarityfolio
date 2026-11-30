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
