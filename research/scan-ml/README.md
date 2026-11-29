# Výzkum: vizuální identifikace karet

Nástroje z měření 22. 11. 2026. Nejsou součástí vydání (`research/` ani `runtime/` build-release nebalí). Výsledky a doporučení jsou v `design/SKENER-MODEL.md`, plán vrstev v `design/SKENER-PLAN.md`.

## Prostředí

`uv venv` s `numpy pillow opencv-python-headless onnxruntime`. Skripty `cc_*` navíc potřebují `torch torchvision timm==1.0.30 safetensors huggingface_hub onnx onnxscript`. Výjimkou je `cc_onnx.py` (onnxruntime, numpy, Pillow, safetensors) a `cc_decide.py`.

Váhy CardCorpus (~572 MB, kontrolní součty v `SHA256SUMS`):

```
python -c "from huggingface_hub import snapshot_download as s; s('cardcorpus/pokemon-card-scanner', local_dir='<weights>')"
```

## CardCorpus Scanner (doporučená cesta)

Vlastní inference podle `SPEC.md` a modelů z [github.com/cardcorpus/pokemon-card-scanner](https://github.com/cardcorpus/pokemon-card-scanner) @ 32185a9 (Apache-2.0). Jejich balíček se neinstaluje ani nespouští.

- `cc_models.py`: detektor rohů QuadDet, narovnání karty, matcher (DINOv3 ViT-S/16 → 512) a hlava otočení.
- `cc_number.py`: čtečka čísla karty (CRNN + CTC), volné čtení hlasováním a shoda s čísly kandidátů.
- `cc_decide.py`: rozhodnutí `auto | choose | none` (vrstva 4) a společné vyhodnocení. Bez PyTorch.
- `cc_index.py <weights> <root> <out.npz> [mps]`: vektory všech 22 925 obrázků katalogu (na M1 Pro s MPS 11–26 min podle zátěže).
- `cc_map.py <weights> <root> <out.npz>`: jejich anglický index namapovaný na naše ID (jen pro srovnání, licence CC BY 4.0).
- `cc_eval.py <weights> <index.npz> <root> <manifest> <outdir>`: pořadí správné karty (top-1/5/10) a uložené výřezy.
- `cc_pipeline.py <weights> <index.npz> <root> <manifest> [out.json]`: celý průběh s PyTorch (detekce, matcher, číslo, rozhodnutí).
- `cc_export.py <weights> <outdir>`: export `detector.onnx`, `matcher.onnx`, `matcher-int8.onnx` (nedoporučeno, ztrácí přesnost) a `number.onnx` s kontrolou shody. fp16 matcher: `onnxruntime.transformers.float16.convert_float_to_float16(keep_io_types=True)`.
- `cc_onnx.py <onnx dir> <weights> <index.npz> <root> <manifest> [out.json] [--fp16] [--threads N] [--crop]`: totéž bez PyTorch. Z toho by vycházela služba na VPS. `--crop` je pro výřez, který už je narovnaný (živý náhled, 600×825). Hotové modely a index jsou v `runtime/scan-ml/cardcorpus/`.
- `cc_picker.py`: zkouška, jestli picker (PE-Core S/16, Apache-2.0) zastoupí matcher (varianta bez licence DINOv3).

## Ostatní

- `onnx_eval.py index|query`: libovolný ONNX embedder nad katalogem a nad narovnanými výřezy (měřen model MTG od dhvazquez).
- `embed.py`, `embed_catalog.py`, `query_eval.py`: výchozí měření s obecným DINOv2-small (`runtime/scan-ml/`).
- `rectify.py`: hledání karty v OpenCV (nahrazuje ho QuadDet).
- `scan-eval.cjs`: celý průběh aplikace v prohlížeči (Playwright) nad místním serverem.
- Testovací sada: `runtime/scan-testset/` (25 fotek z eBay + `manifest.json`).
