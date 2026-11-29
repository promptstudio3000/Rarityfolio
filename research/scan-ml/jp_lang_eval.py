"""Does the scanner pick the right language print? English and Japanese cards, photo-like copies of their pictures.
Usage: jp_lang_eval.py <onnx dir> <weights folder> <index with ja- rows> <POKEMON-COLLECTOR root> <jp-fronts> [n] [out.json]

For n Japanese and n English cards (fixed seed): the catalogue picture made photo-like (smaller, softer, JPEG,
brighter or darker, a little rotated), then the service's picture pass (embed_crops) with Japanese off ("en")
and on ("en,ja"). Counts the top pick, the language the language model settles on, and Japanese picks while off.
Not real photos: the pictures are the index's own, so it measures the language choice, not the matcher.
"""
import gzip, io, json, random, sys, time
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "deploy/scan-service"))
from cc_onnx import OnnxScanner  # noqa: E402

onnx_dir, folder, index, root, fronts = sys.argv[1:6]
n = int(sys.argv[6]) if len(sys.argv) > 6 else 150
out = sys.argv[7] if len(sys.argv) > 7 else None
rnd = random.Random(20261125)
sc = OnnxScanner(onnx_dir, folder, index, root, threads=8)
ids = set(map(str, sc.ids))
jp = [p for p in sorted(Path(fronts).glob("*/*.webp")) if "ja-" + p.stem in ids]
en = [c for c in json.load(gzip.open(Path(root) / "data/card-images.json.gz"))["cards"] if c["id"] in ids]
sample = [("ja-" + p.stem, p) for p in rnd.sample(jp, n)] + [(c["id"], Path(root) / "public" / c["asset"].lstrip("/")) for c in rnd.sample(en, n)]


def photo(path):
    img = Image.open(path).convert("RGB").resize((420, 586), Image.BICUBIC)
    img = img.rotate(rnd.uniform(-2, 2), Image.BICUBIC, fillcolor=(40, 40, 40))
    img = ImageEnhance.Brightness(img).enhance(rnd.uniform(0.8, 1.2)).filter(ImageFilter.GaussianBlur(rnd.uniform(0.3, 1.0)))
    buf = io.BytesIO(); img.save(buf, "JPEG", quality=70)
    return Image.open(io.BytesIO(buf.getvalue())).convert("RGB")


tally = {k: {"top1": 0, "lang_ok": 0, "lang_unsure": 0, "lang_wrong": 0, "ja_picked": 0, "n": 0}
         for k in ("ja:en", "ja:en,ja", "en:en", "en:en,ja")}
rows, t0 = [], time.time()
for truth, path in sample:
    img = photo(path)
    kind = "ja" if truth.startswith("ja-") else "en"
    for langs in (["en"], ["en", "ja"]):
        r = sc.embed_crops([img], langs=langs)[0]
        top = r["candidates"][0][0] if r["candidates"] else None
        t = tally[kind + ":" + ",".join(langs)]
        t["n"] += 1
        t["top1"] += top == truth
        t["ja_picked"] += bool(top and top.startswith("ja-"))
        lang = (r.get("language") or {}).get("language")
        if "ja" in langs:
            t["lang_ok" if lang == kind else "lang_unsure" if lang is None else "lang_wrong"] += 1
        rows.append({"truth": truth, "langs": langs, "top": r["candidates"][:3], "language": r.get("language")})
print(json.dumps(tally, indent=1), f"{time.time() - t0:.0f}s")
if out:
    json.dump({"tally": tally, "rows": rows}, open(out, "w"), indent=1)
