"""Adds the Japanese cards to the scanner index: fingerprints of the pictures jp_fronts.py downloaded.
Usage: cc_index_jp.py <onnx dir> <weights folder> <English index.npz> <jp-fronts folder> <out.npz> [threads]

Takes the English index (cc_index.py; its own "ja-" rows, if any, are dropped), fingerprints every
<jp-fronts>/<set>/<card id>.webp with the ONNX matcher the service runs (384 x 536 already, so as cc_index.py
does) and writes ids "ja-<card id>" after the English ones. The service (deploy/scan-service) tells the two
apart by that prefix: Japanese prints only for collectors who switched them on, chosen by the language model.
"""
import sys, time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "deploy/scan-service"))
from cc_onnx import Matcher, W, H  # noqa: E402

onnx_dir, folder, base, fronts, out = sys.argv[1:6]
threads = int(sys.argv[6]) if len(sys.argv) > 6 else 8
z = np.load(base)
keep = ~np.char.startswith(z["ids"].astype(str), "ja-")
ids, vecs = list(z["ids"][keep]), [z["vecs"][keep].astype(np.float16)]
d = Path(onnx_dir)
m = Matcher(d / "matcher.onnx" if (d / "matcher.onnx").is_file() else d / "matcher-fp16.onnx", Path(folder) / "models/heads.safetensors", threads)
files = sorted(Path(fronts).glob("*/*.webp"))
t0, added = time.time(), 0
for i in range(0, len(files), 32):
    imgs, names = [], []
    for p in files[i:i + 32]:
        try:
            imgs.append(Image.open(p).convert("RGB").resize((W, H), Image.BICUBIC))
            names.append("ja-" + p.stem)
        except Exception as e:
            print("skip", p, e)
    if imgs:
        vecs.append(m.embed(imgs).astype(np.float16)); ids += names; added += len(names)
    if i % 1600 == 0:
        print(i, len(files), f"{time.time() - t0:.0f}s", flush=True)
np.savez_compressed(out, ids=np.array(ids), vecs=np.concatenate(vecs))
print("done", int(keep.sum()), "English +", added, "Japanese", f"{time.time() - t0:.0f}s")
