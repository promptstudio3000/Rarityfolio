# Skener karet: dnešní stav a návrh přesné identifikace

Stav k 22. 11. 2026. Cíl: vždy přesně určená karta (edice, číslo a tisk) a jinak krátký výběr z kandidátů. Skener nikdy nepřidá kartu bez potvrzení.

## Implementace (22. 11. 2026)

- **Prohlížeč:** `public/scan-flow.js`. OCR čte spodní pruh (číslo, kód edice) zvětšený a s povolenými znaky a horní pruh (jméno). Pak volá `POST /api/identify`. Když výsledek není jistý, volá u členů `POST /api/scan-ai`. U jisté karty s víc tisky volá `POST /api/scan-printing`.
- **Párování:** `server/scan.mjs` (`identify`) podle čísla, velikosti edice (`data/set-totals.json`), kódu edice a volné shody jména.
  - Jistá karta musí sedět ve všem a nesmí mít „dvojče“ (stejné jméno i číslo v jiné edici, kterou přečtené údaje nevyloučí).
  - Bez AI rozhodne 1–3 ms po prvním sestavení indexu.
- **AI:** `server/scan-ai.mjs`. Prompt A (přečti), pak párování, případně prompt B (vyber z kandidátů). Výběr podle obrázků platí, jen když ho potvrdí přečtené číslo. Dvojčata z World Championships a karty bez čísla vždy potvrzuje uživatel.
- **Fotka a původ:** ukládají se ke kusu přes V2 (`/api/v2/copy`, `/api/v2/copy-photo`).
- **Kamera:** po vyfocení zůstane 2 minuty pozastavená, takže se prohlížeč znovu neptá. Když se ptá znovu, dialog ukáže, jak kameru pro web povolit natrvalo.
- **Ověření:**
  - Testy `tests/scan.test.mjs`.
  - Upravené obrázky z katalogu, pootočené a stlačené do JPEG: 10 z 10 karet s číslem AI určila správně za 1,2–2,4 s. Základní energie a dotisk z World Championships skončily výběrem, správná karta byla mezi kandidáty.
  - Celý průběh v aplikaci (registrace, sken, přidání s fotkou) na místním serveru.
- **Výběr modelu:** podpis hráče z balíčku World Championships ve zkouškách poznal jen `mistral-large-4` (25 s). Ostatní modely (`gemma4:31b`, `kimi-k3`, `kimi-k3.1-pro`, `glm-5.3-flash`, `mimo-v2.6-flash`) ho přehlédly. Proto toto rozhodnutí zůstává na uživateli.

## Jak skener funguje dnes

1. **Snímek.** Živá kamera s vodicím rámečkem (`public/camera.js`) ořízne obraz na rámeček a uloží ho jako JPEG. Druhá možnost je nahraná fotka.
2. **OCR v prohlížeči.** Tesseract.js (`eng`, `public/features.js` → `runScan`) přečte celý snímek najednou, bez úpravy obrazu a bez čtení jednotlivých oblastí karty.
3. **Párování na serveru.** `server/scan.mjs` → `scanCandidates` projde všech 22 929 karet a každé přidělí body:
   - shoda celého jména 13 bodů, jednotlivých slov nejvýš 6,
   - shoda čísla karty 8 bodů. Z „148/174“ se ale bere jen **148**, číslo za lomítkem se zahazuje,
   - kód nebo název edice v textu 5 bodů.

   Vrátí nejvýš 10 karet s alespoň 8 body. Při shodě bodů rozhoduje abecední pořadí ID.
4. **Tisk.** Konkrétní tisk navrhne, jen když má karta jediný tisk nebo když OCR přečte název varianty. Prakticky si tisk vybírá uživatel.

### Co jsem ověřil na skutečném párování

| Text z karty | Výsledek dnes |
|---|---|
| `Charizard … 4/102` | Base Set, **Base Set 2** (4/130) a Crystal Guardians mají stejné skóre. Pořadí rozhodne abeceda. |
| `Pikachu … 58/102` | Správně Base Set, ale těsně za ním jsou karty z jiných edic. |
| `Gardevoir ex … SVI EN 245/198` | Správně, protože se přečetl kód edice SVI. |
| `Charzard 4/1O2` (běžná chyba OCR) | **Nic.** Jméno ani číslo se nepárují volně. |
| `… OBF EN …` | Edice „Expedition“ má kód `EX`, takže dostává body od každé karty „ex“. |

### Hlavní příčiny nepřesnosti

- **Číslo za lomítkem (počet karet edice) se nepoužívá.** Právě to přitom určuje edici. Stejnou dvojici jméno a číslo má 1 701 kombinací v různých edicích (energie, dotisky, balíčky WCD, McDonald's).
- **Katalog nezná tištěný počet u všech edic:** `official_count` má 137 z 269 edic a `server/set-printed-counts.mjs` dalších 69.
- **OCR čte celou kartu najednou.** Drobné číslo v rohu bývá nejhůř čitelné, proto by se mělo číst zvlášť, zvětšené a jen s povolenými znaky.
- **Párování nesnese chybu OCR** (O/0, I/1, S/5, B/8, chybějící písmeno ve jméně).
- **Tisk (Normal, Reverse, Holo, razítka) OCR nepozná.** Je vidět jen na obraze.

## Cílový průběh

```
fotka ─► 1. místní čtení (zdarma, offline)
            ├─ oblast čísla: „148/174“, „PAL EN“, regulační značka
            ├─ oblast jména: jméno a HP
            └─ celá karta: útoky, ilustrátor
         ─► 2. přesné párování v katalogu (pevná pravidla)
            ├─ 1 jistá karta  ─► výsledek, tisk z čipů nebo z AI
            └─ 0 nebo více    ─► 3. AI (Ollama Cloud)
                                   a) „Přečti kartu“: JSON polí z karty
                                   b) „Vyber z kandidátů“: fotka a oficiální obrázky kandidátů
                                 ─► jistá shoda nebo krátký výběr (nejvýš 6 karet s obrázky)
```

### Krok 1: místní čtení

- Ze snímku z kamery brát plné rozlišení videa, ne náhled. Snímek by měl mít aspoň 1000 px na výšku.
- Spodní pruh karty (asi 12 % výšky) zvětšit 2–3× a přečíst Tesseractem s povolenými znaky `0-9 A-Z /`. Totéž pro horní pruh se jménem. Celá karta se čte jako dnes.
- Rozpoznávat formáty čísel `148/174`, `025/165`, `TG05/TG30`, `GG12/GG70`, `SV045/SV122`, `RC5/RC32`, `H12/H32`, `SL1`, `SH1`, `SWSH123`, `SVP 045`, `XY120`, `BW45`, `SM210`, kód edice u karet od Scarlet & Violet (`PAL EN`) a regulační značku (D–J).

### Krok 2: přesné párování

1. **Číslo a počet.** Když je přečtené číslo i počet karet, kandidáti jsou karty s tím číslem v edicích se stejným tištěným počtem. U podsad (TG, GG, SV, RC) se bere počet podsady.
2. **Kód edice.** Od Scarlet & Violet je tištěný na kartě. Když je přečtený, platí jako tvrdé omezení.
3. **Jméno.** Porovnává se volně (trigramy nebo Levenshtein, tolerance chyb OCR). Je to ověření, ne hlavní klíč.
4. **Jistá karta.** Karta je jistá, když zbyde právě jedna se shodou jména aspoň 0,8. Jinak se nabízí výběr.
5. **Tisk.** Má-li karta jediný tisk, je hotovo. Jinak čipy tisků (už dnes) a návrh z AI (krok 3).

Datový úkol: doplnit tištěný počet u všech edic z TCGdex (`cardCount.official`) a CardCorpusu. Kód `EX` a podobné krátké kódy nesmí bodovat z obyčejného slova.

Samotný krok 1 a 2 bez AI by měl přesně určit většinu moderních karet (SWSH, SV, ME). U nich je číslo, počet i kód edice vytištěný.

### Krok 3: AI přes Ollama Cloud

**Klíč: ano, je potřeba.** Ollama Cloud vyžaduje API klíč (`Authorization: Bearer …`). Stačí stejný klíč, jaký už používají jiné aplikace. NEAR-HACKATHON čte proměnnou `OLLAMA_API_KEY` a volá `https://ollama.com/api/chat`.

- **Kde klíč leží.** Klíč patří jen do prostředí služby `pokelandia` na serveru, třeba `/etc/pokelandia.env` přes `EnvironmentFile=`. Prohlížeč ho nikdy nedostane, fotku posílá jen server.
- **Model.** Pro API se používá název ze seznamu `https://ollama.com/api/tags`. Obrázky dnes umí `gemma4:31b`, `mistral-large-4`, `glm-5.3-flash`, `kimi-k3`, `kimi-k3.1-pro`, `minimax-m3`, `mimo-v2.6-flash`, `mimo-v2.6-pro`, `hy4` a `clef:27b`. Model se nastaví proměnnou `OLLAMA_VISION_MODEL`. Výchozí bude `gemma4:31b` (rychlý, dobře čte text), pro krok „vyber z kandidátů“ silnější model (`kimi-k3` nebo `mistral-large-4`). Konečnou volbu udělá měření na skutečných fotkách.
- **Formát odpovědi.** Ollama Cloud zatím nepodporuje strukturovaný výstup (`format` se schématem). Prompt proto žádá jen JSON. Server ho tolerantně vytáhne (stejně jako `NEAR-HACKATHON/server/ai/ollama.mjs`), ověří ho proti schématu a při chybě se jednou zeptá znovu.
- **Obrázek.** JPEG, delší strana asi 1280 px, base64 v poli `images` zprávy.
- **Limity.** Limit na uživatele (např. 30 AI skenů za hodinu, jen přihlášení), časový limit 25 s. Při výpadku nebo vyčerpaném kreditu se ukáže výběr kandidátů z kroku 2, nic nespadne.
- **Soukromí.** Ollama uvádí zero data retention: obsah se neukládá a netrénuje se na něm. Fotka odchází jen tehdy, když nestačí místní čtení, a v nastavení půjde AI vypnout.

#### Může AI dostat další informace?

Ano, a je to hlavní páka přesnosti. Druhý dotaz („vyber z kandidátů“) dostane fotku a oficiální obrázky kandidátů z vlastního katalogu (`public/assets/card-fronts`), k tomu edici, rok, číslo, počet karet a seznam tisků. Model pak porovnává obraz s obrazem: symbol edice, ilustraci, rámeček a razítka. Ceny, edice a tisky ale vždy pocházejí z katalogu, nikdy z AI.

Po jisté identifikaci může AI navíc odhadnout stav karty (centrování, hrany, povrch). Odhad by se předvyplnil jako stav kusu ve V2, uživatel ho potvrdí.

#### Kdy výsledek AI platí

Server výsledek přijme jako jistý jen tehdy, když platí všechno:

1. Vybraná karta je mezi kandidáty z katalogu.
2. Souhlasí s tím, co jisté přečetl krok 1 nebo AI (číslo, počet, kód edice).
3. Model uvedl `confidence` aspoň 0,9 a viditelné důkazy.

Jinak uživatel uvidí nejvýš 6 kandidátů s obrázky a volbu „Žádná z nich“ (ruční hledání). Výsledek se vždy ukazuje vedle fotky a přidání vyžaduje klepnutí.

## Prompt A: přečti kartu

Prompty jsou anglicky, protože tak modely čtou nejspolehlivěji. Odpověď je jen data.

**System**

```
You are a meticulous Pokémon TCG card transcriber. You report only what is printed
or visibly present on the physical card in the photo. Never complete a field from
memory of what the card "should" say. If something is not clearly legible, use null.
Reply with exactly one JSON object and nothing else.
```

**User** (a obrázek v `images`)

```
Transcribe the Pokémon TCG card in this photo. Return this JSON object:

{
  "is_pokemon_card": true | false,
  "card_side": "front" | "back",
  "language": "en" | "ja" | "de" | "fr" | "it" | "es" | "pt" | "ko" | "zh" | "other" | null,
  "name": string | null,            // title exactly as printed, incl. "ex", "EX", "GX", "V", "VMAX",
                                    // "VSTAR", "δ", "☆", "LV.X", owner prefixes like "Team Rocket's"
  "hp": number | null,
  "supertype": "Pokémon" | "Trainer" | "Energy" | null,
  "subtypes": [string],             // e.g. "Basic", "Stage 1", "Item", "Supporter", "Stadium", "Tool"
  "collector_number": string | null,// the part before the slash, copied exactly: "148", "025",
                                    // "TG05", "GG12", "SV045", "RC5", "H12", "SWSH123", "SVP 045"
  "printed_total": string | null,   // the part after the slash: "174", "TG30", "GG70"; null if no slash
  "set_code": string | null,        // set abbreviation printed beside the number (2023+ cards, e.g. "PAL")
  "regulation_mark": string | null, // single letter in a small box at the bottom left (D–J)
  "rarity_symbol": "circle" | "diamond" | "star" | "double_star" | "triple_star" | "gold_star"
                   | "promo_star" | "none" | null,
  "set_symbol": string | null,      // short description of the expansion symbol, or null
  "illustrator": string | null,     // text after "Illus."
  "copyright_line": string | null,  // e.g. "©2023 Pokémon/Nintendo/Creatures/GAME FREAK"
  "attacks": [string],              // attack names in print order
  "abilities": [string],
  "finish": "non_holo" | "holo" | "reverse_holo" | "full_art" | "textured" | "unknown",
  "edition_mark": "1st_edition" | "shadowless" | "none" | null,
  "stamps": [string],               // visible stamps or overprints, e.g. "Prerelease", "Staff",
                                    // "Pokémon League", "Battle Academy", "Play! Pokémon",
                                    // "World Championships", "Pokémon Day", "Professor Program"
  "border": "yellow" | "silver" | "gold" | "black" | "white" | "none" | null,
  "signature": string | null,       // printed player signature (World Championships decks)
  "confidence": {
    "name": 0..1, "collector_number": 0..1, "printed_total": 0..1, "set_code": 0..1, "finish": 0..1
  },
  "issues": [string]                // e.g. "glare over number", "card in sleeve", "partly cropped",
                                    // "several cards visible"
}

Rules:
- The collector number is on the bottom strip: bottom left on 2011+ cards,
  bottom right on older ones. Zoom in mentally and copy characters exactly; keep leading
  zeros and letter prefixes. If one digit is hidden, return null, do not guess it.
- "holo" means foil only inside the artwork window; "reverse_holo" means foil on the card
  body outside the artwork; "full_art" means the artwork covers the whole card.
- If several cards are visible, describe only the one closest to the centre.
- If only the card back is visible, set card_side to "back" and leave the rest null.
```

## Prompt B: vyber z kandidátů

Posílá se fotka jako první obrázek a za ní oficiální obrázky kandidátů ve stejném pořadí jako v seznamu.

**User**

```
Image 1 is a photo of one physical Pokémon card. Images 2–{n+1} are official scans of the
candidate catalogue cards listed below, in the same order.

Candidates:
{for each: "[k] id=<card id> · <name> · <set name> (<set code>, <year>) · <number>/<printed total>
 · printings: <printing id> = <variant/edition/stamp>, …"}

What the photo reads (may contain OCR errors): {JSON z kroku 1 nebo z promptu A}

Decide which candidate is exactly the same card: same artwork, same name, same collector
number and printed total, and the same set symbol. Reprints often share artwork and name
but differ in set symbol, number, copyright year, border, stamps or a player signature,
so check those. Then decide the printing only from visible evidence (foil pattern,
stamps, 1st Edition mark).

Reply with exactly one JSON object:
{
  "match": "<candidate id>" | null,
  "printing": "<printing id>" | null,
  "confidence": 0..1,
  "evidence": [string],             // visible facts that decided it
  "rejected": { "<candidate id>": "reason" }
}
Use null for match when none is clearly identical or when you are not certain.
Use null for printing when the finish or stamp cannot be seen.
```

## Postup zavedení

1. **Bez AI (největší přínos, bez nákladů).**
   - Doplnit tištěné počty u všech edic.
   - Párovat podle čísla, počtu a kódu edice, jméno volně.
   - Číst zvlášť spodní pruh karty.
   - Opravit falešné body za kód `EX`.
   - Výběr kandidátů s obrázky a volbou „Žádná z nich“.
2. **AI záloha.**
   - Endpoint `POST /api/scan-ai`, jen přihlášení. Obrázek nejvýš 1,5 MB.
   - Prompty A a B, limity, časový limit, tolerantní JSON.
   - Proměnné `OLLAMA_API_KEY` a `OLLAMA_VISION_MODEL`.
3. **Měření přesnosti.**
   - Sada skutečných fotek se známým ID karty a tisku a skript, který měří přesnost kroků 1 a 2 a každého modelu.
   - Volitelně záznam, jestli uživatel potvrdil navrženou kartu, bez ukládání fotky.
   - Tím se dá ověřit, jak blízko jsme ke 100 %, a vybrat model.

## Co je potřeba od provozovatele

- Uložit `OLLAMA_API_KEY` do prostředí služby na serveru (klíč nikdy nezasílat do chatu ani do repozitáře).
- Pro měření 20–50 fotek vlastních karet různých ér, ideálně i s odlesky a v obalech.
- Rozhodnout, jestli AI poběží automaticky při nejisté shodě, nebo až na tlačítko „Zkusit AI“.
