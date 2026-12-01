"""Picture galleries for Yu-Gi-Oh! and One Piece: one Tithies embedding (mtg_print.embed) per picture
of our own catalogue (public/assets/card-fronts/<game>/<key>.jpg), int8 with one scale per row.

  ygo  key = passcode (the artwork; every set print of that artwork shares it)
  op   key = printed code (OP01-001; parallels share the regular print's picture)

Build or refresh (only new pictures are embedded, removed ones dropped):
  python gallery.py --game ygo --images /opt/ps3000/apps/rarityfolio/current/public/assets/card-fronts/ygo

The galleries live in $SCAN_MODELS/galleries/<game>.npz; the service loads them at start (server.py,
POST /gallery/match with X-Game). Measured on our own galleries (design/SKENER-OCR-MERENI.md).
"""
import argparse, glob, hashlib, io, os, sys, tempfile, time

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
        with np.load(path, allow_pickle=False) as z:
            self.keys = [str(k) for k in z["keys"]]
            self.vectors = z["vectors"]
            self.scales = z["scales"]
            self.hashes = z["hashes"].tolist() if "hashes" in z else []
            self.model = str(z["model"]) if "model" in z else None

    def __len__(self):
        return len(self.keys)

    def search(self, v, k=12):
        return mtg_print.search(self.vectors, self.scales, self.keys, v, k)


def build(recognizer, images, out, model):
    files = {os.path.basename(f).rsplit(".", 1)[0]: f for f in glob.glob(os.path.join(images, "*.jpg"))}
    old, g = {}, None
    if os.path.isfile(out):
        g = Gallery(out)
        if g.model == model:
            old = {k: (digest, g.vectors[i], g.scales[i]) for i, (k, digest) in enumerate(zip(g.keys, g.hashes))}
    keys, vectors, scales, hashes = [], [], [], []
    started, made = time.time(), 0
    for key in sorted(files):
        try:
            with open(files[key], "rb") as source:
                data = source.read()
            digest = hashlib.sha256(data).hexdigest()
            if key in old and old[key][0] == digest:
                _, v, s = old[key]
            else:
                with Image.open(io.BytesIO(data)) as picture:
                    v, s = quantize(mtg_print.embed(recognizer, picture.convert("RGB")))
                made += 1
        except (OSError, ValueError) as err:
            print(f"skipped {key}: {err}", file=sys.stderr)
            continue
        hashes.append(digest)
        keys.append(key)
        vectors.append(v)
        scales.append(s)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if g is not None and g.model == model and g.keys == keys and g.hashes == hashes:
        return len(keys), made, False
    fd, tmp = tempfile.mkstemp(suffix=".npz", dir=os.path.dirname(out))
    os.close(fd)
    try:
        np.savez(tmp, keys=np.array(keys), hashes=np.array(hashes), model=model,
                 vectors=np.stack(vectors) if vectors else np.zeros((0, 384), np.int8),
                 scales=np.array(scales, np.float32))
        os.replace(tmp, out)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return len(keys), made, True


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", choices=GAMES, required=True)
    ap.add_argument("--images", required=True)
    ap.add_argument("--models", default=os.environ.get("SCAN_MODELS", "/opt/ps3000/apps/rarityfolio-scan/models"))
    ap.add_argument("--threads", type=int, default=int(os.environ.get("SCAN_THREADS", "3")))
    a = ap.parse_args()
    model_path = os.path.join(a.models, "mtg", "card-recognizer.onnx")
    with open(model_path, "rb") as stream:
        fingerprint = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            fingerprint.update(block)
    rec = mtg_print.session(model_path, a.threads)
    n, made, changed = build(rec, a.images, path_of(a.models, a.game), "embedding-v1:" + fingerprint.hexdigest())
    print(f"{a.game}: {n} pictures, {made} embedded, changed={int(changed)}")
