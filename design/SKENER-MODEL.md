# Vizuální model skeneru („Shazam“): průzkum, měření, doporučení

Stav k 22. 11. 2026. Navazuje na `design/SKENER-PLAN.md` (vrstvy 3 a 4). Nástroje jsou v `research/scan-ml/`, nic z toho není v `server/`, `public/` ani ve vydání.

## Shrnutí

- **Hotový model existuje a stačí.** Jde o [CardCorpus Scanner](https://huggingface.co/cardcorpus/pokemon-card-scanner), zveřejněný 21. 11. 2026 přímo pro Pokémon karty. Obsahuje detektor rohů, model obrázku karty („matcher“), čtečku čísla karty a další menší modely. Jeho kód jsem neinstaloval ani nespouštěl. Napsal jsem vlastní inferenci podle jejich specifikace (`research/scan-ml/cc_*.py`) a výsledky odpovídají jejich indexu (kosinus 0,992–0,999).
- **Na naší sadě 25 fotek:**
  - top-1 **21/25**, top-5 **25/25**, jméno 25/25 jen proti našim oficiálním obrázkům (dřívější obecný DINOv2: 5/25 a 11/25),
    - všechny 4 chyby na 1. místě jsou dotisky se stejnou ilustrací, které rozliší až číslo karty;
    - s jejich indexem (víc obrázků na kartu) top-1 24/25.
  - **S rozhodovací vrstvou (číslo karty z vlastní čtečky):** 22 karet automaticky správně, **0 špatně**, 3× výběr se správnou kartou.
  - **125 uměle zhoršených fotek** (zmenšení, rozmazání, JPEG, otočení, tma): **0 špatně přidaných karet**. Nejisté případy končí výběrem.
  - Rychlost: ~0,9 s na fotku na CPU (M1 Pro, 4 vlákna, bez PyTorch), z toho 0,33 s obrázek a 0,56 s čtení čísla. Na 4jádrové VPS odhadem 1,5–2,5 s. Dnešní AI potřebuje 3–17 s.
- **Licence:** kód a většina vah je Apache-2.0. Matcher je odvozený z DINOv3 a platí pro něj [DINOv3 License](https://huggingface.co/cardcorpus/pokemon-card-scanner/blob/main/LICENSES/DINOv3-License.md): komerční použití povoluje, nejde o copyleft jako GPL/AGPL. Při šíření vah (např. do prohlížeče) je ale potřeba přiložit text licence a uvést „Built with DINOv3“. Podrobnosti jsou v části „Licence“.
- **Doporučení:** zapojit jako vrstvy 3 a 4 přes malou službu v Pythonu na VPS (onnxruntime, bez PyTorch) s **vlastním indexem z našich 22 925 obrázků**. AI zůstane rozhodčím jen pro případy „vyber“ a jako pojistka. Vlastní trénink teď potřeba není. Plán a odhad nákladů pro případ, že by licence DINOv3 vadila, jsou na konci.

## Měření na naší sadě

**Sada:** `runtime/scan-testset/`, 25 skutečných fotek z eBay (v ruce, v obalu, pod úhlem, s odleskem, Base Set až Mega Evolution). Počítá se přesná karta (ID z katalogu). Když má index víc obrázků jedné karty, počítá se karta jednou.

**Hledání karty na fotce:** detektor QuadDet z CardCorpus našel kartu na všech 25 fotkách (obrysy jsem kontroloval na náhledech). Na syntetické scéně se 6 kartami našel všech 6. Prototyp v OpenCV (`rectify.py`) to dřív zvládl asi u poloviny fotek.

### Vrstva 3: pořadí správné karty

| Model | Index | 1. místo | Top 3 | Top 5 | Top 10 | Správné jméno na 1. místě |
|---|---|---|---|---|---|---|
| DINOv2-small, obecný (dřívější měření, vyrovnání v OpenCV) | naše obrázky | 5 | – | 10 | 11 | – |
| MTG EfficientNet-Lite0 (dhvazquez, jen karty MTG), výřezy z QuadDet | naše obrázky | 20 | – | 21 | 21 | – |
| picker CardCorpus (PE-Core S/16, **Apache-2.0**), výřezy z QuadDet | naše obrázky | 18 | – | 24 | 25 | – |
| **CardCorpus matcher** (DINOv3 ViT-S/16) | **naše obrázky** (22 925) | **21** | **24** | **25** | **25** | **25** |
| CardCorpus matcher | jejich index namapovaný na naše ID (49 474 obrázků, 22 342 karet) | 24 | 25 | 25 | 25 | 25 |

Všechny 4 chyby matcheru nad naším indexem jsou dotisky se stejnou ilustrací:
- Poliwrath Base Set 13/102 proti Evolutions 25/108,
- Vaporeon Jungle holo 12/64 proti non-holo 28/64,
- Charizard Evolutions proti variantě z TCG Collector,
- Fire Energy (Base Set 2 a další).

Obrázek je od sebe neodliší. Rozhodne číslo karty (vrstva 4).

Jejich index pomáhá, protože má u starých karet víc obrázků (holo, shadowless a další kopie). Jejich fotky („views“) jsou ale k nerozeznání od oficiálních obrázků: nejlepší shoda s „view“ je stejná nebo nižší než s oficiálním obrázkem. Známky, že by v jejich datech byly naše testovací fotky, jsem nenašel.

**Dvojčata v katalogu:** 2 995 karet (13 %) má téměř totožný oficiální obrázek jiné karty (kosinus ≥ 0,97), z toho 97 % se stejným jménem. U nich vždy rozhoduje číslo nebo uživatel.

### Vrstvy 3 + 4: rozhodnutí bez AI

Detekce → matcher → top 10 → čtečka čísla → pravidla (`cc_decide.py`). Výsledek bez PyTorch (`cc_onnx.py`) je stejný jako s PyTorch.

| Index | Automaticky správně | **Automaticky špatně** | Výběr se správnou kartou | Výběr bez ní | Nic |
|---|---|---|---|---|---|
| **naše obrázky** (25 fotek z eBay) | **22** | **0** | 3 | 0 | 0 |
| naše obrázky, výřezy 600×825 jako z živého náhledu (bez detekce, polovina vzhůru nohama, JPEG 80) | 22 | 0 | 3 | 0 | 0 |
| naše + jejich index | 22 | 0 | 3 | 0 | 0 |

Výběr (`choose`) nastal u:
- Lucario DP 6/130 proti dotisku Burger King 2008 (čtečka přečetla „6/110“),
- Charizard Evolutions proti variantě (čtečka přečetla „11/106“ místo 11/108),
- Fire Energy (6 stejných obrázků).

Dnešní čtení přes AI dává 25/25, ale za 3–17 s a se sítí.

### Odolnost: uměle zhoršené fotky (5 × 25 fotek, náš index)

| Zhoršení | Automaticky správně | **Špatně** | Výběr se správnou | Výběr bez ní |
|---|---|---|---|---|
| zmenšeno na 640 px (delší strana) | 21 | **0** | 4 | 0 |
| rozmazání (Gauss, 0,25 % delší strany) | 15 | **0** | 10 | 0 |
| JPEG kvalita 15 | 21 | **0** | 3 | 1* |
| otočeno o 90° | 22 | **0** | 3 | 0 |
| tma (jas 35 %) | 22 | **0** | 3 | 0 |
| **celkem 125 fotek** | **101** | **0** | **23** | **1** |

\* Fire Energy má víc než 6 dotisků se stejným obrázkem a výběr se ořízl na 6. Po zvětšení výběru na 10 je správná karta v seznamu (ověřeno). Základní energie potřebují v UI vlastní výběr podle edice (desítky dotisků).

Při rozmazání model častěji nechá vybrat uživatele, ale nikdy nepřidá jinou kartu. Čtečka čísla na rozmazaných fotkách „čte“ nesmysly (opakovaně 4/123), proto pravidla nikdy nerozhodují jen podle čísla.

### Rychlost (CPU, 4 vlákna, M1 Pro, onnxruntime, bez PyTorch)

Medián na 25 fotkách, 4 vlákna, onnxruntime 1.32, stroj s jinými procesy v pozadí (load 5–6):

| Krok | fp32 | fp16 |
|---|---|---|
| detekce rohů (delší strana 1280) | 126 ms | 125 ms |
| matcher, 4 natočení + hlava otočení + hledání v 22 925 vektorech | 195 ms | 208 ms |
| čtečka čísla (180 výřezů) + shoda s čísly kandidátů | 561 ms | 550 ms |
| **celkem** | **0,90 s** | **0,92 s** |

- **fp16 stačí:** je stejně rychlý jako fp32, dává stejné výsledky a má poloviční velikost.
- **VPS:** 4 jádra x86 bez GPU budou odhadem 1,5–3× pomalejší, tedy 1,5–2,5 s na fotku. Neměřeno.
- **Jak zrychlit:**
  - Číslo číst jen u dvojčat a těsných rozdílů. Bez čtení čísla je to 0,33 s. Čtení ale zároveň hlídá „číslo patří jinému kandidátovi“, takže doporučuji ho nechat.
  - U výřezu na výšku zkoušet jen 2 natočení (0° a 180°): matcher pak trvá zhruba 100 ms.
  - Zmenšit počet výřezů pro číslo (180 → 60).

### Export a velikosti

| Soubor | Velikost | Shoda s PyTorch |
|---|---|---|
| `detector.onnx` | 5,5 MB | max. odchylka výstupu 0,005 |
| `matcher.onnx` (fp32) | 87 MB | kosinus 1,0000 |
| `matcher-fp16.onnx` | 44 MB | kosinus 1,0000 |
| `matcher-int8.onnx` (dynamická kvantizace) | 22 MB | kosinus 0,76–0,92, **nepoužívat** |
| `number.onnx` | 4,2 MB | max. odchylka 0,00003 |
| náš index `catalog-cc.npz` (22 925 × 512, fp16) | 21 MB | – |

## Průzkum: co existuje

Prohledal jsem GitHub, Hugging Face a články (dotazy na rozpoznávání karet Pokémon, MTG, Yu-Gi-Oh a „card scanner“). Licence jsem ověřoval v repozitářích a na kartách modelů.

| Projekt | Co to je | Pokémon | Formát, velikost | Licence kódu / vah | Přesnost (podle autorů) | Pro nás |
|---|---|---|---|---|---|---|
| **[CardCorpus Scanner](https://huggingface.co/cardcorpus/pokemon-card-scanner)** ([kód](https://github.com/cardcorpus/pokemon-card-scanner)) | Detektor rohů QuadDet (1,4 M parametrů), matcher DINOv3 ViT-S/16 doladěný na kartách a fotkách (21,8 M), čtečka čísla CRNN (1,1 M), „picker“ tisků PE-Core S/16 (23,8 M), jazyk, index 256 tisíc obrázků (214 tisíc karet, 16 jazyků) | ano, všechny anglické edice do 21. 11. 2026 | safetensors (PyTorch + timm), export do ONNX funguje (níže) | kód Apache-2.0; matcher DINOv3 License; ostatní váhy Apache-2.0; index CC BY 4.0 | přesný tisk: šanony 97,6–98,3 %, fotky z telefonu 87,8 %, různé fotky z praxe 87,1 % | **ano, doporučuji** |
| [TCG-AR](https://github.com/ULiege-VIULab/tcg-ar) (ULiège, [článek](https://arxiv.org/abs/2607.02090)) | Oriented R-CNN + EfficientNet-B0 (otočení) + ArcFace ResNet-50, 20 360 karet z pokemontcg.io | ano | PyTorch, mmrotate, váhy na Google Drive | **GPL-3.0** | top-1 85,1 %, top-5 96,2 % na skutečných fotkách | ne: GPL a těžké závislosti; potvrzuje ale, že metric learning na syntetických datech funguje |
| [dhvazquez/mtg_card_identification_embeddings](https://huggingface.co/dhvazquez/mtg_card_identification_embeddings) | EfficientNet-Lite0 + SubCenterArcFace, vektor 256, karty MTG | ne (MTG) | ONNX 3,7 MB (int8) až 14 MB (fp32) | váhy MIT, tréninkový repozitář bez licence | recall@1 94,1 % (syntetická validace MTG) | změřeno níže, na Pokémon bez přetrénování nestačí; postup tréninku je dobrá předloha |
| [dhvazquez/mtg_card_pose_estimation](https://huggingface.co/dhvazquez/mtg_card_pose_estimation) | DETRPose, 4 rohy karty | rozměr karty stejný | ONNX 7,2 MB (fp16, WebGPU) | MIT | AP 0,999 (syntetická validace) | záložní detektor; neměřil jsem, QuadDet našel všech 25 karet |
| [jackttv/card-scanner-yolo-pose](https://huggingface.co/jackttv/card-scanner-yolo-pose) | YOLO pose, 4 rohy | ano | PyTorch (Ultralytics) | **AGPL-3.0** | – | ne (AGPL) |
| [jackttv/card-scanner-siglip-lora](https://huggingface.co/jackttv/card-scanner-siglip-lora) (kód [Tabletop-Village/card-scanner-siglip](https://github.com/Tabletop-Village/card-scanner-siglip)) | LoRA na SigLIP2-so400m, galerie 57 913 produktů (EN a JP Pokémon, One Piece) | ano | adaptér 36 MB + základní model ~400 M parametrů (1,6 GB fp32) | váhy Apache-2.0, kód **AGPL-3.0** | 508/514 přesný tisk na historických skenech (použitých i k výběru modelu) | neměřil jsem: na 4jádrové VPS bez GPU řádově sekundy na dotaz, do prohlížeče nepoužitelný |
| [PokVault Rev](https://didierrlopes.github.io/pokemon-card-scanner-paper) | Obecný CLIP ViT-B/16 (Xenova, kvantovaný) v prohlížeči, 17 531 karet, rohy klasickým CV | ano | ONNX ~90 MB | článek, kód bez licence | neuvádí | ne: obecný model bez doladění, odpovídá našemu měření DINOv2 (5/25) |
| [jslok/card-scanner](https://github.com/jslok/card-scanner) | pHash + dHash nad ~20 tisíci anglických karet | ano | hash | repozitář už neexistuje (404) | – | ne: hashe jsou křehké na perspektivu a odlesky |
| [ArmanetPierre/pokemon-tcg-scanner](https://github.com/ArmanetPierre/pokemon-tcg-scanner) | iOS: detekce, MobileCLIP2-S2, čtení čísla | ano | Core ML | kód MIT, váhy MobileCLIP2 **Apple AMLR** (jen výzkum) | obraz sám 74 %, s číslem 89,7 % (39 fotek) | ne (licence vah) |
| [remote-event/pokemon-tcg-scanner](https://github.com/remote-event/pokemon-tcg-scanner), [kenruizinoue/another_scanner_ml](https://github.com/kenruizinoue/another_scanner_ml) | DINOv2-S + FAISS (+ ORB, RF-DETR pro číslo) | ano | PyTorch / ONNX | MIT | 73/86 (kenruizinoue) | ne: obecný DINOv2 bez doladění, stejný princip jako naše výchozí měření |
| [jeffreygoodgood/pokemon-card-scanner](https://github.com/jeffreygoodgood/pokemon-card-scanner) | YOLO11 OBB + EfficientNet-B0, triplet loss | jen 558 karet ze 3 edic SV | PyTorch | bez licence (YOLO11 je AGPL) | 95,5 % (22 fotek) | ne |
| Placené: CardSight AI, Ximilar | API | ano | – | služba | výrobci 97–99,5 % | beze změny proti `SKENER-PLAN.md`, vrstva 6 |

**Poznámka k datům a právům:** každý z modelů se učil na oficiálních obrázcích karet (© The Pokémon Company a další). Index obsahuje jen vektory, ne obrázky. Naše aplikace obrázky karet stejně už zobrazuje, takže se tím pro nás nic nemění.

## Licence

| Část | Licence | Co z ní plyne |
|---|---|---|
| Kód `cardcorpus-scanner` (předloha naší inference) | Apache-2.0 | Při převzetí kódu ponechat NOTICE a uvést původ (v `research/scan-ml/cc_*.py` je to v hlavičce). |
| Detektor, čtečka čísla, hlava otočení, picker, jazykový model | Apache-2.0 | Volně i komerčně, s NOTICE. |
| **Matcher** (`matcher.safetensors`) | **DINOv3 License** (Meta, 19. 8. 2025) | Komerční použití, úpravy i šíření povoluje bez poplatku. Při šíření (váhy v prohlížeči nebo v balíčku ke stažení) je nutné přiložit text licence a v aplikaci uvést „Built with DINOv3“. Zakazuje vojenské použití a použití v rozporu se sankcemi, uživatel odškodňuje Metu a Meta může podmínky měnit. Nejde o GPL ani AGPL, zdrojový kód aplikace zveřejňovat nemusíme. |
| Jejich index (`index/`) | CC BY 4.0 | Jen s uvedením zdroje („CardCorpus“). Doporučuji ho nepoužívat a stavět vlastní index z našich obrázků, který jejich index nepotřebuje. |

Pokud by DINOv3 License nevyhovovala, existuje varianta čistě pod Apache-2.0 (viz „Varianta jen s Apache-2.0“).

## Jak to zapojit (podklad pro session redesignu)

**Doporučená cesta: služba v Pythonu na VPS.** Node 24 zůstává bez npm závislostí, model běží vedle něj.

- **Prostředí:** Python 3.12, `onnxruntime`, `numpy`, `pillow`. PyTorch ani OpenCV nejsou potřeba (perspektivní narovnání umí Pillow).
- **Soubory (~75 MB):** `detector.onnx` (5,5 MB), `matcher-fp16.onnx` (44 MB, vektory shodné s fp32) nebo `matcher.onnx` (87 MB), `number.onnx` (4,2 MB), `heads.safetensors` → 2 malé matice pro otočení (lze uložit do `.npz`), náš index `catalog-cc.npz` (22 925 × 512 fp16, 21 MB).
- **Rozhraní:** `POST /scan` na `127.0.0.1` s JPEG fotkou → `{decision: "auto"|"choose"|"none", card, choices[], candidates[{id, sim}], read{text, votes}, quad, ms}`. Node rozhodne, co ukáže: `auto` přidá po potvrzení jako dnes, `choose` ukáže čipy, `none` nabídne AI nebo ruční hledání.
- **Živý náhled:** klient (`public/live-scan.js` ze session „Sjednocení verzí a integrací“) posílá na `POST /api/scan-match` už narovnaný výřez 600×825, případně vzhůru nohama. Pro to je režim bez detekce (`cc_onnx.py --crop`): na 25 takových výřezech vyšlo stejně 22 auto / 0 špatně / 3 výběry. Odpověď má mít tvar jako `/api/scan-ai`: `{status: 'certain'|'choose', card, candidates, score}`. `auto` odpovídá `certain`.
- **Pořadí vrstev:** fotka → služba (vrstvy 3+4) → když `auto`, hotovo; když `choose` s dvojčaty, ukázat čipy (AI je nerozliší lépe než číslo); když `choose` jinak nebo `none`, zavolat dnešní AI (vrstva 5) s kandidáty ze služby.
- **Index:** po každé změně katalogu přepočítat `cc_index.py` (PyTorch, na M1 Pro s GPU naměřeno 11–26 min podle zátěže stroje) a nahrát 21 MB soubor. Nové karty stačí dopočítat a připojit. Verze bez PyTorch by šla postavit na `cc_onnx.Matcher` (na VPS odhadem 30–60 min, neměřeno). Index se staví z našich obrázků, takže nové edice v katalogu jsou v něm hned, bez čekání na CardCorpus.
- **Prohlížeč později (volitelně, offline režim):** onnxruntime-web (WASM, ~10 MB) + detektor + matcher fp16 + index ≈ 80 MB, uložené v service workeru. CSP povoluje vlastní skripty a WASM, takže by stačilo knihovnu uložit do `public/vendor/`. Na telefonu odhadem 0,5–2 s na sken (WASM), s WebGPU méně. Licence DINOv3 při tom vyžaduje přiložit text licence.
- **Co vzít z prototypu:**
  - `cc_onnx.py`: celé jádro služby bez PyTorch (detektor, narovnání, matcher, otočení, čtečka čísla, CTC v numpy, režim `--crop`),
  - `cc_decide.py`: rozhodnutí a prahy,
  - hotové modely a index v `runtime/scan-ml/cardcorpus/` (s licencemi).

  `cc_models.py`, `cc_number.py` a `cc_pipeline.py` jsou totéž s PyTorch, pro export a přepočet indexu.

**Rozhodovací pravidla prototypu** (`cc_decide.py`). Prahy jsou převzaté z CardCorpus. Na víc fotkách zatím ověřená nejsou, jen na 25 + 125 zhoršených.

| Situace | Rozhodnutí |
|---|---|
| nejlepší shoda < 0,70 | `none` (asi to není karta, nebo ji neznáme) |
| jediný kandidát do 0,03 od nejlepšího a náskok ≥ 0,05 | `auto` podle obrázku |
| jediný kandidát, menší náskok | `auto`, jen když ho potvrdí číslo (volné čtení nebo shoda CTC o ≥ 1,0); jinak `choose` |
| přečtené číslo patří jinému kandidátovi | `choose` |
| víc „dvojčat“: do 0,03 od nejlepšího, nebo stejné jméno do 0,10 (dotisk stejné ilustrace) | `auto`, jen když volné čtení čísla sedí právě na jedno z nich, nebo když shoda CTC jedno jasně vede (o ≥ 1,0) a všechna dvojčata mají číslo tvaru n/d; jinak `choose` z nejvýš 10 dvojčat |

## Varianta jen s Apache-2.0

Matcher je jediná část pod DINOv3 License. Náhrady jsem změřil na stejných výřezech a nad naším indexem:

| Náhrada | Licence | 1. místo | Top 5 | Top 10 | Čas na výřez | Velikost |
|---|---|---|---|---|---|---|
| matcher CardCorpus (pro srovnání) | DINOv3 | 21 | 25 | 25 | ~50 ms | 44 MB fp16 |
| picker CardCorpus (PE-Core S/16, celý obrázek 448×320) | Apache-2.0 | 18 | 24 | 25 | ~80 ms (PyTorch) | ~48 MB fp16 (odhad, neexportováno) |
| MTG EfficientNet-Lite0 (dhvazquez, bez přetrénování) | MIT | 20 | 21 | 21 | ~35 ms | 3,7–14 MB |

- **Picker** najde správnou kartu mezi 10 kandidáty vždy, ale s menším náskokem. Výsledkem by bylo víc výběrů a méně automatických určení. Hlava otočení je trénovaná na matcher, takže by se natočení muselo řešit jinak (tvar obrysu, čtení čísla v obou natočeních).
- **MTG model** je malý a rychlý, na Pokémon kartách ale u 4 fotek správnou kartu nemá ani v top 10. Jako výchozí bod pro doladění (viz „Vlastní trénink“) je ideální, licence MIT.
- **Detektor a čtečka čísla** jsou Apache-2.0 a zůstávají v obou variantách.

Pokud DINOv3 License projde, doporučuji matcher. Pokud ne, nejlevnější cesta je doladit picker nebo MTG model na našich obrázcích (odhad 15–40 $ GPU, týden práce).

## Vlastní trénink (teď není potřeba)

Hotový model na naší sadě stačí. Vlastní trénink by měl smysl, když:
1. DINOv3 License nebude přijatelná,
2. bude potřeba menší model do prohlížeče (pod 10 MB),
3. přibudou stovky potvrzených fotek uživatelů (vrstva 7) a bude se vyplácet doladění.

**Postup:**
- **Data:** našich 22 925 obrázků. Z každého se za běhu tvoří zhoršené varianty: perspektiva ±25°, odlesk a pruhy foilu, obal a toploader (poloprůhledná vrstva s odrazy), rozmazání pohybem i zaostřením, šum, JPEG, teplota barev, stín, pozadí (stůl, ruka, šanon), prsty přes okraj. K tomu potvrzené fotky z vrstvy 7.
- **Model:** PE-Core S/16 (Apache-2.0, 22 M parametrů) nebo EfficientNet-Lite0/MobileNetV4-S (Apache-2.0, 3–4 M, do prohlížeče), vektor 512, SubCenterArcFace (k=3, m=0,5, s=30) jako u modelu MTG.
- **Dvojčata:** karty se stejným oficiálním obrázkem (dotisky, energie) sloučit do jedné třídy. Rozliší je až číslo karty, model by se je učil zbytečně.
- **Detektor a čtečka čísla:** převzít QuadDet a CRNN z CardCorpus (Apache-2.0), netrénovat znovu.
- **Odhad nákladů:** 25 epoch × 22 925 tříd × 32 variant ≈ 18 milionů obrázků na běh.
  - ViT-S/16 na 1× A100: asi 4 h na běh.
  - EfficientNet-Lite0: asi 1,5 h.
  - Se 3–4 pokusy 10–16 GPU hodin, při 1,5–2,5 $/h tedy **15–40 $**.
  - Na M1 Pro (MPS) je ViT nepoužitelně pomalý (desítky hodin), malý konvoluční model by trval přes noc na každý běh.
- **Pracnost:** 5–8 dní:
  - zhoršování obrázků: 2 dny,
  - trénink a měření: 2–3 dny,
  - export a zapojení: 1–2 dny.
- **Čekaná přesnost:** podle TCG-AR (85 % top-1 na skutečných fotkách) a MTG modelu (94 % na syntetice) bez skutečných fotek spíš pod CardCorpus, který se učil i na nich. Proto má smysl jen s fotkami uživatelů.

## Rizika a otevřené otázky

- **Malá sada:** 25 fotek z eBay je málo a jsou poměrně dobré (světlo, velká karta). Před nasazením změřit na 100–200 fotkách z telefonu, hlavně na kartách, u kterých dnešní skener selhal.
- **Překrytí s tréninkem:** CardCorpus se učil i na skutečných fotkách. Naše fotky z eBay v jejich datech být mohou. Nepřímý test: v jejich indexu žádná fotka nesedí na naše fotky výrazně lépe než oficiální obrázek. Čistý test dají až nové fotky z telefonu.
- **Nové edice:** matcher zná karty do 21. 11. 2026. Pro novější karty stačí přidat jejich obrázky do našeho indexu, protože jde o hledání podobnosti, ne o klasifikaci. Jak dobře to pak funguje, zatím změřit nejde.
- **Tisk:** matcher nerozliší 1st Edition, reverse holo ani razítka (sám to tak uvádí). Tisk se dál řeší podle `SKENER-PLAN.md` (návrh od AI, čipy).
- **Základní energie** mají desítky dotisků se stejným obrázkem. Skener u nich vždy skončí výběrem (až 10 kandidátů). UI by pro ně mělo mít výběr podle edice nebo roku.
- **Čtečka čísla si vymýšlí:** u rozmazaných fotek opakovaně „čte“ 4/123 s 10–13 hlasy. Proto pravidla nikdy nepřijmou kartu jen podle čísla proti obrázku a čtení musí sedět na jednoho z kandidátů z obrázku.
- **Licence DINOv3** se může změnit (Meta si to vyhrazuje). Pokud by to vadilo, je tu varianta jen s Apache-2.0.

