# Live skener — víc karet najednou (návrh a stav)

23. 11. 2026. Cíl: aplikace sama sbírá karty z živého videa (víc karet v záběru, i z dálky),
rychle je pozná, postupně je upřesňuje a plní panel „Co vidím“ (máš / chybí, cena, proklik na detail).

## Proč to dřív šlo jen zblízka

- `/api/scan-frame` na serveru neexistoval → karty vždy hledal slabý detektor obrysů v prohlížeči
  (snímek 360 px, karta ≥ 1,2 % plochy, jednobarevný stůl, karty se nesmí dotýkat).
- Detektor ve scan-service umí víc karet, ale `scan()` použil jen první.
- Výřez z videa 1920×1080; obrázek (matcher 224 px) jde i z dálky, číslo (čtečka 960×1340) ne.
- Live si nic nepamatoval (po 20 s zapomněl).

## Pipeline

1. **Najít** — `POST /api/scan-frame` (~2× za s): serverový detektor vrátí rohy všech karet.
   Bez serveru záložní detektor v prohlížeči.
2. **Sledovat** — jedna stopa na fyzickou kartu (štítek jede s ní, „still“ = karta v klidu).
3. **Vyfotit** — když nové karty stojí, vezme se jeden snímek v plném rozlišení videa.
4. **Poznat** — `POST /api/scan-match {image, quads, number:false}`: rychlý průchod podle obrázku
   (~0,25 s/karta, stav `likely`), pak `number:true` po dvou kartách (~1,2 s/karta):
   `certain` jen když číslo potvrdí obrázek nebo rozsoudí dvojčata, jinak `likely` / `choose`.
5. **Upřesnit** — karta, která není jistá, se vyfotí znovu, když je v záběru ≥ 1,35× větší (max 3×).
6. **Panel „Co vidím“** — relace za celou dobu běhu aplikace: náhled, jméno (jistá → detail,
   jinak výběr ve skeneru), číslo a sada, máš ×N / chybí, cena v zobrazované měně, štítek asi/vyber,
   kopie = nejvíc stejných karet viditelných naráz, součet hodnoty, „Vymazat seznam“.

## Fáze

| Fáze | Obsah | Stav |
|---|---|---|
| 1 | serverová detekce víc karet, dávkové poznávání z plného snímku, rychlý + plný průchod, panel relace, opakované focení při přiblížení | živé od 23. 11. (release 20261123-0116-6d806ba6) |
| 2 | ostré snímky v plném rozlišení senzoru (Android `ImageCapture.takePhoto`, iPhone 4K stream / nejostřejší snímek), výběr nejlepšího výřezu (ostrost, odlesk) | — |
| 3 | šipka „přibliž se sem“ jen u nejistých karet, fronta „K upřesnění“ (výřezy v IndexedDB, výběr tapnutím, AI na pozadí), hromadné „Přidat chybějící“ | — |
| 4 | detektor v telefonu (onnxruntime-web / WebGPU) | — |

## Měření (Mac M-series, CPU, 3 vlákna; VPS bude pomalejší)

- Detekce celého snímku 1920×1080: 0,15–0,23 s; našla 8/8, 15/15, 18/18 karet (syntetické stoly
  ze skutečných fotek `runtime/scan-testset`).
- Karta ~350 px vysoká: obrázek top-1 14/18; plné rozhodnutí jisté jen u menšiny (číslo nečitelné) —
  proto live označuje výsledek bez potvrzeného čísla jako „asi“. U 6×3 jednou `auto` špatně
  (Charizard xy12-11 vs. TCG Classic) → v live jen `likely`, ne jisté.
- Jednokartový skener po refaktoru `scan()` beze změny: 22 auto_ok, 0 auto_wrong, 3 choose.

## Soubory

- `deploy/scan-service/cc_onnx.py` — `identify()` (jedna karta podle quadu, `number=False` = rychlý průchod),
  `cards()` (všechny karty snímku); `scan()` je beze změny chování. `research/scan-ml/cc_onnx.py` je starší kopie.
- `deploy/scan-service/server.py` — `POST /detect`, `POST /identify` (X-Quads, X-Number); detekce má
  vlastní zámek, aby štítky jely i během poznávání.
- `server/scan-match.mjs` — `scanFrame`, `scanMatch` s `quads`; limity za 10 min: 600 poznání, 1 500 snímků.
- `public/live-scan.js`, `public/app.css` (blok „Co vidím“), `tests/scan-match.test.mjs`.

Nasazení: nová scan-service vyžaduje restart `pokelandia-scan` (activate.sh ho zkouší restartovat).
Index modelu se nemění.
