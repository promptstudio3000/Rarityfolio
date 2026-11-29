"""Can CardCorpus's print picker (PE-Core S/16 fine-tune, Apache-2.0) stand in for the matcher (DINOv3 License)?
Upstream uses it only to tell apart the prints of one painting; here it fingerprints the whole catalogue.
Usage:
  cc_picker.py index <weights folder> <POKEMON-COLLECTOR root> <out.npz> [device]
  cc_picker.py query <weights folder> <index.npz> <crops dir> <manifest.json>
Input: the whole upright card resized to 448 x 320 (h x w, bicubic), mean/std 0.5; timm's PE-Core head kept.
"""
import gzip, json, math, sys, time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from safetensors.torch import load_file

sys.path.insert(0, str(Path(__file__).parent))
from cc_models import clamped_sdpa


class Picker:
    def __init__(self, folder, device="cpu"):
        import timm
        spec = json.loads((Path(folder) / "pipeline.json").read_text())["picker"]
        self.h, self.w = spec["size"]
        self.net = timm.create_model(spec["backbone"]["arch"], pretrained=False, img_size=(self.h, self.w))
        sd = load_file(str(Path(folder) / "models/picker.safetensors"))
        self.net.load_state_dict({k[9:]: v for k, v in sd.items() if k.startswith("backbone.")})
        self.net.to(device).eval(); self.device = device

    @torch.no_grad()
    def embed(self, imgs):
        x = torch.stack([torch.from_numpy(((np.asarray(i.convert("RGB").resize((self.w, self.h), Image.BICUBIC), np.float32) / 255 - 0.5) / 0.5)
                                          .transpose(2, 0, 1)) for i in imgs]).to(self.device)
        orig = F.scaled_dot_product_attention; F.scaled_dot_product_attention = clamped_sdpa
        try:
            f = self.net(x)
        finally:
            F.scaled_dot_product_attention = orig
        return F.normalize(f, dim=-1).float().cpu()


if __name__ == "__main__":
    mode, folder = sys.argv[1:3]
    if mode == "index":
        root, out = sys.argv[3:5]; device = sys.argv[5] if len(sys.argv) > 5 else "cpu"
        p = Picker(folder, device)
        cards = json.load(gzip.open(Path(root) / "data/card-images.json.gz"))["cards"]
        ids, vecs, t0 = [], [], time.time()
        for i in range(0, len(cards), 64):
            batch = cards[i:i + 64]
            vecs.append(p.embed([Image.open(Path(root) / "public" / c["asset"].lstrip("/")) for c in batch]).numpy().astype(np.float16))
            ids += [c["id"] for c in batch]
            if i % 3200 == 0: print(i, len(cards), f"{time.time() - t0:.0f}s", flush=True)
        np.savez_compressed(out, ids=np.array(ids), vecs=np.concatenate(vecs)); print("done", len(ids), f"{time.time() - t0:.0f}s")
    else:
        index, crops, manifest = sys.argv[3:6]
        torch.set_num_threads(4)
        p = Picker(folder); z = np.load(index); ids, V = z["ids"], z["vecs"].astype(np.float32)
        ranks, ms = [], []
        for it in json.load(open(manifest)):
            t = time.perf_counter(); v = p.embed([Image.open(Path(crops) / f"{it['label']}.jpg")])[0].numpy()
            s = V @ v; o = np.argsort(-s); ms.append((time.perf_counter() - t) * 1000)
            r = int(np.where(ids[o] == it["truth"])[0][0]) + 1; ranks.append(r)
            print(f"{it['label']:34} #{r:<6} top={ids[o[0]]}:{s[o[0]]:.3f}")
        print(json.dumps({k: sum(1 for r in ranks if r <= n) for k, n in (("top1", 1), ("top5", 5), ("top10", 10))} | {"n": len(ranks), "median_ms": float(np.median(ms))}))
