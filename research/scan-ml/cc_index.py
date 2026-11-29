"""Fingerprints of every catalogue picture with the CardCorpus matcher.
Usage: cc_index.py <weights folder> <POKEMON-COLLECTOR root> <out.npz> [device]

Each picture is resized to the matcher's straightened size (384 x 536, bicubic), as a photo's card is,
then fingerprinted (512 float16, unit length). ~4 min on an M1 Pro GPU (mps).
"""
import gzip, json, sys, time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from cc_models import Matcher, W, H

folder, root, out = sys.argv[1:4]
device = sys.argv[4] if len(sys.argv) > 4 else "cpu"
cards = json.load(gzip.open(Path(root) / "data/card-images.json.gz"))["cards"]
m = Matcher(folder, device)
ids, vecs, t0 = [], [], time.time()
for i in range(0, len(cards), 64):
    imgs, keep = [], []
    for c in cards[i:i + 64]:
        try:
            imgs.append(Image.open(Path(root) / "public" / c["asset"].lstrip("/")).convert("RGB").resize((W, H), Image.BICUBIC))
            keep.append(c["id"])
        except Exception as e:
            print("skip", c["id"], e)
    if imgs:
        vecs.append(m.embed(imgs).numpy().astype(np.float16)); ids += keep
    if i % 3200 == 0:
        print(i, len(cards), f"{time.time() - t0:.0f}s", flush=True)
np.savez_compressed(out, ids=np.array(ids), vecs=np.concatenate(vecs))
print("done", len(ids), f"{time.time() - t0:.0f}s")
