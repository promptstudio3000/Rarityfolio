"""Any ONNX card embedder over our catalogue, queried with already straightened test crops.
Usage:
  onnx_eval.py index <model.onnx> <HxW> <norm> <POKEMON-COLLECTOR root> <out.npz>
  onnx_eval.py query <model.onnx> <HxW> <norm> <index.npz> <crops dir> <manifest.json>
<norm>: imagenet | half (mean/std 0.5) | unit (RGB in [0, 1]).
The whole card is squashed to HxW (bilinear), as both MTG models (dhvazquez) do.
"""
import gzip, json, sys, time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

NORMS = {"imagenet": ([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]), "half": ([0.5] * 3, [0.5] * 3), "unit": ([0.0] * 3, [1.0] * 3)}


class Onnx:
    def __init__(self, path, hw, norm, threads=4):
        o = ort.SessionOptions(); o.intra_op_num_threads = threads
        self.s = ort.InferenceSession(path, o, providers=["CPUExecutionProvider"])
        self.inp = self.s.get_inputs()[0].name
        self.h, self.w = map(int, hw.split("x"))
        m, sd = NORMS[norm]; self.mean, self.std = np.array(m, np.float32), np.array(sd, np.float32)

    def __call__(self, imgs):
        x = np.stack([((np.asarray(i.convert("RGB").resize((self.w, self.h), Image.BILINEAR), np.float32) / 255 - self.mean) / self.std)
                      .transpose(2, 0, 1) for i in imgs]).astype(np.float32)
        v = self.s.run(None, {self.inp: x})[0].reshape(len(imgs), -1)
        return v / np.linalg.norm(v, axis=1, keepdims=True)


if __name__ == "__main__":
    mode, model, hw, norm = sys.argv[1:5]
    e = Onnx(model, hw, norm, threads=8 if mode == "index" else 4)
    if mode == "index":
        root, out = sys.argv[5:7]
        cards = json.load(gzip.open(Path(root) / "data/card-images.json.gz"))["cards"]
        ids, vecs, t0 = [], [], time.time()
        for i in range(0, len(cards), 32):
            imgs, keep = [], []
            for c in cards[i:i + 32]:
                try: imgs.append(Image.open(Path(root) / "public" / c["asset"].lstrip("/"))); keep.append(c["id"])
                except Exception as ex: print("skip", c["id"], ex)
            vecs.append(e(imgs).astype(np.float16)); ids += keep
            if i % 3200 == 0: print(i, len(cards), f"{time.time() - t0:.0f}s", flush=True)
        np.savez_compressed(out, ids=np.array(ids), vecs=np.concatenate(vecs)); print("done", len(ids), f"{time.time() - t0:.0f}s")
    else:
        index, crops, manifest = sys.argv[5:8]
        z = np.load(index); ids, V = z["ids"], z["vecs"].astype(np.float32)
        ranks, ms = [], []
        for it in json.load(open(manifest)):
            im = Image.open(Path(crops) / f"{it['label']}.jpg")
            t = time.perf_counter(); v = e([im])[0]; s = V @ v; o = np.argsort(-s); ms.append((time.perf_counter() - t) * 1000)
            ti = np.where(ids == it["truth"])[0]
            r = int(np.where(o == ti[0])[0][0]) + 1 if len(ti) else -1; ranks.append(r)
            print(f"{it['label']:34} #{r:<6} top={ids[o[0]]}:{s[o[0]]:.3f}")
        print(json.dumps({k: sum(1 for r in ranks if 0 < r <= n) for k, n in (("top1", 1), ("top5", 5), ("top10", 10))} | {"n": len(ranks), "median_ms": float(np.median(ms))}))
