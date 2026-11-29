"""Rank of the true card for each test photo with the CardCorpus detector + matcher over our own index.
Usage: cc_eval.py <weights folder> <index.npz> <POKEMON-COLLECTOR root> <manifest.json> <outdir> [device] [--rectify-cv]

--rectify-cv uses our OpenCV rectify.py instead of the QuadDet detector (to separate detection from matching).
Writes <outdir>/results.json and the straightened crops.
"""
import gzip, json, sys, time
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps

sys.path.insert(0, str(Path(__file__).parent))
from cc_models import Detector, Matcher, poly_area

args = [a for a in sys.argv[1:] if not a.startswith("--")]
folder, index, root, manifest, outdir = args[:5]
device = args[5] if len(args) > 5 else "cpu"
use_cv = "--rectify-cv" in sys.argv
torch.set_num_threads(4)  # the VPS has 4 cores

z = np.load(index)
ids = z["ids"]; V = torch.from_numpy(z["vecs"].astype(np.float32))
cards = {c["id"]: c for c in json.load(gzip.open(Path(root) / "data/card-images.json.gz"))["cards"]}
det, mat = Detector(folder, device), Matcher(folder, device)
Path(outdir).mkdir(parents=True, exist_ok=True)

def load(path):
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    s = 3000 / max(img.size)
    return img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS) if s < 1 else img

res = []
for item in json.load(open(manifest)):
    img = load(item["file"]); truth = item["truth"]
    t0 = time.perf_counter()
    if use_cv:
        import cv2
        from rectify import find_card
        score = None
        crop, how = find_card(cv2.cvtColor(np.asarray(img), cv2.COLOR_RGB2BGR))  # already straightened
        img = Image.fromarray(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)); w, h = img.size
        quad = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
    else:
        found = det(np.asarray(img))
        if found:
            score, quad = found[0]; how = "quad"
        else:
            w, h = img.size; quad = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32); how, score = "none", 0.0
    t1 = time.perf_counter()
    crop, f, up, q = mat.orient_embed(img, quad, V)
    t2 = time.perf_counter()
    sims = V @ f
    order_ = torch.argsort(sims, descending=True).numpy()
    t3 = time.perf_counter()
    # one entry per card (an index can hold several pictures of a card): its best row
    seen, uniq = set(), []
    for j in order_:
        if ids[j] not in seen:
            seen.add(ids[j]); uniq.append(j)
    uniq_ids = [ids[j] for j in uniq]
    r = uniq_ids.index(truth) + 1 if truth in seen else -1
    tname = cards.get(truth, {}).get("name")
    rn = sum(1 for c in uniq_ids[:max(r, 1) - 1] if cards.get(c, {}).get("name") == tname) + 1 if r > 0 else -1
    same = {c for c in seen if cards.get(c, {}).get("name") == tname}
    top = [(str(ids[j]), round(float(sims[j]), 4)) for j in uniq[:10]]
    crop.save(f"{outdir}/{item['label']}.jpg", quality=88)
    row = {"label": item["label"], "truth": truth, "rank": r, "rank_same_name": rn, "of_same_name": int(len(same)),
           "name_ok": cards.get(uniq_ids[0], {}).get("name") == tname,
           "how": how, "det_score": round(float(score or 0), 3), "upright_p": round(up, 3),
           "area_frac": round(float(poly_area(quad) / (img.width * img.height)), 3),
           "top": top, "gap": round(top[0][1] - top[1][1], 4),
           "ms": {"detect": round((t1 - t0) * 1000), "embed4": round((t2 - t1) * 1000), "search": round((t3 - t2) * 1000)}}
    row["name_ok"] = bool(row["name_ok"])
    res.append(row)
    print(f"{item['label']:34} #{r:<5} same-name#{rn}/{len(same):<3} {how:4} det={row['det_score']:.2f} up={up:.2f} "
          f"top={top[0][0]}:{top[0][1]:.3f} gap={row['gap']:.3f} {row['ms']}", flush=True)
rs = [r["rank"] for r in res]
summary = {k: sum(1 for x in rs if 0 < x <= n) for k, n in (("top1", 1), ("top3", 3), ("top5", 5), ("top10", 10))}
summary.update(same_name_top1=sum(1 for r in res if r["rank_same_name"] == 1), name_top1=sum(r["name_ok"] for r in res),
               n=len(res), median_ms={k: float(np.median([r["ms"][k] for r in res])) for k in ("detect", "embed4", "search")})
print(json.dumps(summary))
json.dump({"summary": summary, "rows": res}, open(f"{outdir}/results.json", "w"), indent=1)
