# Plán přesné identifikace karet (vrstvy)

Stav k 22. 11. 2026. Cíl: žádná špatně přidaná karta, co nejvíc karet určených automaticky a jinak správná karta vždy mezi pár nabídnutými kandidáty, ze kterých vybere uživatel.

## Kde jsme dnes (měřeno)

**Testovací sada:** `runtime/scan-testset/`, 25 skutečných fotek z inzerátů na eBay. Zachycují karty v ruce, v obalu, pod úhlem, s odleskem a daleko od objektivu, od Base Setu (i 1st Edition) po Mega Evolution 2025. Identitu každé karty ověřuje TCGdex. Sada slouží jen k místnímu testování a do vydání nejde.

**Měření:** `scratchpad/tools/scan-eval.cjs` prochází celou aplikaci v prohlížeči (OCR, server, AI).

| Verze | Automaticky správně | Špatně | Kandidáti | Nic |
|---|---|---|---|---|
| Produkce 1312 | 20 | 0 | 3 | 2 |
| + opravy z 22. 11. (níže) | **25** | **0** | 0 | 0 |

Doba na kartu je 3–17 s. Téměř vše jde přes AI, protože místní OCR na fotkách pod úhlem číslo nepřečte.

**Co bylo špatně a je opravené:**
- AI zapsala „5/82“ do pole pro číslo. Server teď číslo a počet karet rozdělí (`tidyRead`).
- Regulační značka „G“ se brala jako kód edice a shoda kartu zamítla. Kód edice teď platí jen jako 2–4 písmena.
- Jedna chybná číslice (GG89 místo GG69) kartu vyřadila. Karta se stejným jménem a číslem o jednu číslici jinde se teď nabídne.
- Klient volal AI podruhé kvůli tisku i u karet, které AI už přečetla. Limit 30 volání za 10 minut se tak vyčerpal a poslední karty AI nedostaly. Druhé volání teď probíhá jen u karet určených v telefonu a limit je 120 za 10 minut.
- „Není to karta Pokémon“ byla slepá ulička (opraveno ve 1304). Prázdný seznam s hláškou „Vyberte kartu“ opravila session UX ve 1312.
- Server zapisuje jeden řádek o výsledku každého skenu přes AI (bez fotky a bez uživatele). Další problémové skeny tak půjdou dohledat.

**Co zatím nevíme:** fotky z eBay jsou poměrně dobré (dobré světlo, karta je velká). Nejvíc pomohou fotky z tvého telefonu, hlavně ty, u kterých skener selhal. Sada by měla dorůst na 100–200 fotek.

**Zrychlení AI cesty (22. 11., vydání 1509):**
- AI startuje hned po přípravě fotky, souběžně s místním OCR.
- Pokyn pro AI obsahuje jen pole potřebná k párování. Regulační značka z něj zmizela, protože se pletla s kódem edice.
- Tisk se u karet určených v telefonu bere z téže odpovědi AI.
- Když AI vidí jinou kartu než telefon, výsledek to ukáže.

Výběr modelu na 25 fotkách (jen AI, server):

| Model | Správně | Špatně | Medián | p90 |
|---|---|---|---|---|
| **kimi-k3** (výchozí) | 24 | 0 | 2,5 s | 5,0 s |
| gemma4:31b | 22 | 0 | 3,6 s | 11,5 s |
| glm-5.3-flash | 22 | 0 | 2,5 s | 4,3 s |
| mimo-v2.6-flash | 21 | **1** | 2,1 s | 4,8 s |
| minimax-m3 | 16 | 0 | 8,2 s | 15,9 s |

Celý průběh v aplikaci: 25/25 správně a 0 špatně. Medián je 5,0 s (dřív 5,5 s), p90 9,5 s (dřív 12,5 s), nejdéle 11,1 s (dřív 16,6 s).


**Vizuální model v provozu (22. 11., vydání 1631):**
- CardCorpus Scanner (detektor rohů, matcher DINOv3, čtečka čísla) běží na serveru jako služba `pokelandia-scan` (Python + onnxruntime, 127.0.0.1:4389, asi 265 MB paměti).
- Aplikace ho volá přes `POST /api/scan-match`.
- Na 25 fotkách: 22 jistých, 0 špatně, 3 výběry. Na serveru trvá 1,6–3 s na sken, první volání po startu asi 7 s.
- Klient ho spojuje s AI: model jako první, AI pro výběr a tisk (session „Sjednocení verzí a integrací“).
- Index obrázků (`catalog-cc.npz`) je potřeba přepočítat při změně karet v katalogu (`research/scan-ml/cc_index.py`).

## Vrstvy

### 1. Kvalitní snímek (v prohlížeči)
- Kartu v rámečku vyrovnat: najít její rohy a perspektivně ji narovnat na 600×825. Rohy hledá vlastní detekce v JS bez OpenCV (asi 2 kB kódu oproti 2–6 MB OpenCV.js). Když selže, vezme se výřez podle vodítka.
- Kontrolovat ostrost (rozptyl Laplaciánu) a z kamery vzít nejostřejší ze 2–3 snímků. Rozmazání je podle měření jiných aplikací největší příčina nepřečteného čísla.
- Z vyrovnané karty vyříznout oba spodní rohy s číslem a zvětšit je 3–4×.
- **Přínos:** čtení čísla v telefonu i v AI. **Pracnost:** 2–3 dny.

### 2. Místní čtení a přesné párování (hotové, doladit)
- Tesseract nad výřezy rohů: režim jednoho řádku, jen číslice a lomítko, navíc invertovaná varianta pro bílý text na full art kartách.
- `identify()`: číslo, tištěný počet karet, kód edice a volná shoda jména. Jistá karta musí souhlasit ve všem a nesmí mít dvojče.
- **Přínos:** rychlé určení bez sítě a bez AI. **Pracnost:** 1–2 dny.

### 3. „Shazam“ nad vlastními obrázky

**Měření 22. 11.** Hotový model DINOv2-small (ONNX, 768 čísel na obrázek) bez doladění, vektory všech 22 925 karet (výpočet 25 min na Macu). Hledání karty na fotce prototypem v OpenCV, 25 fotek z testovací sady.

| Dotaz | 1. místo | Top 5 | Top 10 |
|---|---|---|---|
| Celá fotka | 1 | 6 | 7 |
| Vyrovnaná karta | 5 | 10 | 11 |
| Jen mezi kartami se stejným jménem | 15 | 21 (top 3) | – |

**Závěr:** hotový obecný model bez doladění hlavní vrstvou být nemůže. Plete si podobné ilustrace, hlavně dotisky World Championships, a hledání karty na fotce selže nebo je nepřesné asi u poloviny fotek. Použitelný je jen k seřazení kandidátů se známým jménem.

Aby fungoval jako „Shazam“, potřebuje:
- lepší hledání karty na fotce,
- model doladěný na uměle zhoršených fotkách karet (postup ArcFace jako v TCG-AR, asi týden práce a pár hodin pronajatého GPU).

Do té doby zůstává hlavní cestou čtení přes AI (25 z 25).

Původní návrh:
- **Vektory obrázků:** pro všech 23 tisíc obrázků z katalogu se předem spočítá vektor modelem DINOv2-S nebo SigLIP2 (ONNX, asi 22–90 MB). Přidá se 3–5 uměle zhoršených variant každé karty (úhel, odlesk, obal, rozmazání). Index má 6–9 MB a hledá se hrubou silou za několik milisekund.
- **Dotaz:** vyrovnaná fotka se převede na vektor (v prohlížeči přes WebGPU/WASM, nebo na serveru přes malou službu v Pythonu) a vrátí se 10 nejbližších karet.
- **Kontrola, že jde o kartu:** příliš velká vzdálenost znamená, že na fotce není karta. Nahradí to dotaz na AI.
- **Doladění:** později malý model trénovaný na umělých fotkách. Podle publikovaných výsledků takové modely dávají 85–97 % na první pozici a 99 % mezi prvními pěti. Trénink stačí na pár hodin pronajatého GPU.
- **Přínos:** většina karet do 1 s, i na fotkách pod úhlem, kde OCR selže. **Pracnost:** 4–6 dní bez doladění, pak asi týden na doladění.

### 4. Rozhodnutí mezi kandidáty bez AI
- Pro 10 kandidátů z vrstvy 3 se porovná číslo z OCR, tištěný počet, kód edice a jméno.
- Pruh s číslem a oblast symbolu edice se porovnají s oficiálním obrázkem kandidáta. Tím se rozliší dotisky se stejnou ilustrací (Base Set proti Celebrations).
- Automaticky se přijme, jen když vše souhlasí a nezbylo žádné dvojče.
- **Pracnost:** 3–5 dní.

### 5. AI jako rozhodčí (hotové, zlepšit)
- **Co dostane:** vyrovnanou kartu, zvětšené rohy s číslem a jeden obrázek s kandidáty A–E místo šesti samostatných.
- **Co odpoví:** nejdřív přesný přepis čísla, pak písmeno vybraného kandidáta. Na kartu ji mapuje kód, ne model.
- **Pracnost:** 1–2 dny.

### 6. Placené rozpoznávání jako další hlas (volitelné)
- **CardSight AI:** zdarma 750 volání měsíčně, pak asi 0,003 $ za volání.
- **Ximilar:** z EU, asi 0,007–0,01 € za volání, vrací číslo i počet karet.
- Volá se jen tehdy, když se vrstvy 3–5 neshodnou. Přesnost uváděnou výrobci (97–99,5 %) jsem neověřoval.
- **Pracnost:** 1 den.

**Google Lens a vyhledávání obrázků nedoporučuji:**
- Google na Lens nemá oficiální API.
- SerpApi s Googlem soudně spoří.
- Výsledky jsou inzeráty a k přesnému číslu nevedou.
- Bing Visual Search Microsoft v roce 2025 ukončil.

### 7. Opravy od uživatelů a průběžné měření
- Ke každému skenu se uloží, co skener navrhl a co uživatel nakonec vybral (bez fotky, ledaže ji uloží ke kusu).
- Z toho vznikne přehled přesnosti po vrstvách.
- Potvrzené fotky se se souhlasem přidají jako další vzory do vrstvy 3. Skener se tak učí na reálných kartách.
- Testovací sada se rozšíří o fotky uživatelů. Každá změna skeneru se na ní změří dřív, než půjde do produkce.

### Tisk (holo, reverse, razítka)
- Z jedné fotky tisk často nejde poznat jistě.
- **Kombinace:**
  - **Návrh od AI (už funguje).**
  - **Šablona razítka 1st Edition a stínu shadowless u karet WOTC.**
  - **„Test náklonu“:** dva snímky z kamery. Mění-li se jas jen v okně ilustrace, jde o holo, mění-li se na těle karty, jde o reverse.
- Dvojčata a nejasné případy vybírá uživatel z čipů.

## Doporučené pořadí

1. **Hned:** nasadit opravy z 22. 11. (vydání nad živým 1328).
2. **Vrstva 1** (vyrovnání a výřezy) a **vrstva 5** (AI nad výřezy). Rychle zlepší čtení čísla.
3. **Vrstva 3** (Shazam) s **vrstvou 4**. Hlavní zrychlení a odolnost, AI se pak volá jen výjimečně.
4. **Vrstva 7**: učení z oprav a měření.
5. Podle výsledků **vrstva 6** jako pojistka.

Realistický cíl podle jiných aplikací: přibližně 0 špatně přidaných karet, 60–85 % určených úplně automaticky (bez AI) a 98–99 % se správnou kartou mezi 6 kandidáty. S AI jako rozhodčím už dnešní sada dosáhla 25 z 25.
