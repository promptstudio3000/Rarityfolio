"""Prototype of the "Shazam" layer (3) and the decision without AI (4) on the CardCorpus models (PyTorch).

photo -> QuadDet corners -> 4 turns straightened, matcher fingerprint, orientation head -> top 10 of our
index -> card straightened at 960 x 1340 -> number reader -> cc_decide.decide: auto | choose | none.
cc_onnx.py is the same without PyTorch.

Usage: cc_pipeline.py <weights folder> <index.npz> <POKEMON-COLLECTOR root> <manifest.json> [out.json]
"""
import json, sys, time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).parent))
from cc_decide import Catalog, decide, evaluate, twins_of
from cc_models import Detector, Matcher, straighten
from cc_number import NumberReader


class Scanner:
    def __init__(self, folder, index, root, device="cpu"):
        z = np.load(index)
        self.ids = z["ids"]; self.V = torch.from_numpy(z["vecs"].astype(np.float32))
        self.catalog = Catalog(root)
        self.det, self.mat, self.num = Detector(folder, device), Matcher(folder, device), NumberReader(folder, device)

    def top(self, f, k=10):
        """One entry per card (an index can hold several pictures of one), best first."""
        sims = (self.V @ f).numpy()
        out, seen = [], set()
        for j in np.argsort(-sims):
            if self.ids[j] not in seen:
                seen.add(self.ids[j]); out.append((str(self.ids[j]), round(float(sims[j]), 4)))
                if len(out) == k:
                    break
        return out

    def scan(self, img):
        t = {}; t0 = time.perf_counter()
        found = self.det(np.asarray(img))
        w, h = img.size
        quad = found[0][1] if found else np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
        t["detect"] = time.perf_counter() - t0; t0 = time.perf_counter()
        _, f, up, q = self.mat.orient_embed(img, quad, self.V)
        cands = self.top(f)
        t["match"] = time.perf_counter() - t0; t0 = time.perf_counter()
        lg = self.num.logits(straighten(img, q, 960, 1340))
        read = self.num.read(lg)
        fits = {}
        for c in dict.fromkeys([c for c, _ in cands[:4]] + twins_of(cands, self.catalog)):  # the ones decide() looks at
            fs = self.num.fit(lg, self.catalog.nd_numbers(c))
            if fs:
                fits[c] = max(fs.values())
        t["number"] = time.perf_counter() - t0
        out = {"candidates": cands, "upright_p": round(up, 3), "detected": bool(found), "read": read, "fits": fits,
               "quad": q.round(1).tolist()}
        out.update(decide(cands, read, fits, self.catalog))
        out["t"] = t
        return out


if __name__ == "__main__":
    folder, index, root, manifest = sys.argv[1:5]
    torch.set_num_threads(4)
    evaluate(Scanner(folder, index, root), manifest, sys.argv[5] if len(sys.argv) > 5 else None)
