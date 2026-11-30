"""Picture galleries for Yu-Gi-Oh! and One Piece: one Tithies embedding (mtg_print.embed) per picture
of our own catalogue (public/assets/card-fronts/<game>/<key>.jpg), int8 with one scale per row.

  ygo  key = passcode (the artwork; every set print of that artwork shares it)
  op   key = printed code (OP01-001; parallels share the regular print's picture)

Build or refresh (only new pictures are embedded, removed ones dropped):
  python gallery.py --game ygo --images /opt/ps3000/apps/rarityfolio/current/public/assets/card-fronts/ygo

The galleries live in $SCAN_MODELS/galleries/<game>.npz; the service loads them at start (server.py,
POST /gallery/match with X-Game). Measured on our own galleries (design/SKENER-OCR-MERENI.md).
"""
import argparse, glob, os, sys, time

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mtg_print  # noqa: E402

GAMES = ("ygo", "op")


def path_of(models, game):
    return os.path.join(models, "galleries", game + ".npz")


def quantize(v):
    scale = float(np.abs(v).max() / 127) or 1.0
    return np.round(v / scale).astype(np.int8), np.float32(scale)


class Gallery:
    def __init__(self, path):
        z = np.load(path, allow_pickle=False)
        self.keys = [str(k) for k in z["keys"]]
        self.vectors = z["vectors"]
        self.scales = z["scales"]

    def __len__(self):
        return len(self.keys)

    def search(self, v, k=12):
        return mtg_print.search(self.vectors, self.scales, self.keys, v, k)


def build(recognizer, images, out):
    files = {os.path.basename(f).rsplit(".", 1)[0]: f for f in glob.glob(os.path.join(images, "*.jpg"))}
    old = {}
    if os.path.isfile(out):
        g = Gallery(out)
        old = {k: (g.vectors[i], g.scales[i]) for i, k in enumerate(g.keys) if k in files}
    keys, vectors, scales = [], [], []
    started, made = time.time(), 0
    for key in sorted(files):
        if key in old:
            v, s = old[key]
        else:
            try:
                v, s = quantize(mtg_print.embed(recognizer, Image.open(files[key]).convert("RGB")))
            except Exception as err:  # noqa: BLE001 — a broken picture is skipped, not fatal
                print(f"skipped {key}: {err}", file=sys.stderr)
                continue
            made += 1
            if made % 500 == 0:
                print(f"{made} embedded, {time.time() - started:.0f} s", flush=True)
        keys.append(key)
        vectors.append(v)
        scales.append(s)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    tmp = out + ".part.npz"
    np.savez(tmp, keys=np.array(keys), vectors=np.stack(vectors) if vectors else np.zeros((0, 384), np.int8), scales=np.array(scales, np.float32))
    os.replace(tmp, out)
    return len(keys), made


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", choices=GAMES, required=True)
    ap.add_argument("--images", required=True)
    ap.add_argument("--models", default=os.environ.get("SCAN_MODELS", "/opt/ps3000/apps/rarityfolio-scan/models"))
    ap.add_argument("--threads", type=int, default=int(os.environ.get("SCAN_THREADS", "3")))
    a = ap.parse_args()
    rec = mtg_print.session(os.path.join(a.models, "mtg", "card-recognizer.onnx"), a.threads)
    n, made = build(rec, a.images, path_of(a.models, a.game))
    print(f"{a.game}: {n} pictures, {made} new")
