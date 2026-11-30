"""Magic: The Gathering picture layer: the Tithies card-scanner models (Apache-2.0,
https://huggingface.co/tithies/card-scanner), ONNX on CPU.

  detector    card-detector.onnx: the card's 4 corners in a photo (768 px, heat map + corner offsets, stride 4)
  recognizer  card-recognizer.onnx: DINOv2-small picture embedding (224 px, 384 dimensions)
  index       index-*.bin + prints-*.json.gz: one int8 embedding per Scryfall print (about 105,000)

match(img, crop) -> {"top": [[scryfall_id, similarity], ...], "heat": detector score}. The Node side
(server/mtg-match.mjs) maps the Scryfall ids to catalogue cards and decides; the printed number read
by OCR on the device settles reprints with the same picture.

Measured on 952 synthetic phone shots of 119 catalogue cards (design/SKENER-OCR-MERENI.md): right
name 952/952, right print first 92 %.
"""
import glob, gzip, json, os, struct

import numpy as np
import onnxruntime as ort
from PIL import Image

MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
CHUNK = 16384  # rows of the index scored at once: about 25 MB of float32 instead of 160 MB


def newest(folder, pattern):
    files = sorted(glob.glob(os.path.join(folder, pattern)))
    return files[-1] if files else None


def available(folder):
    return all(os.path.isfile(os.path.join(folder, f)) for f in ("card-detector.onnx", "card-recognizer.onnx")) and bool(
        newest(folder, "index-*.bin") and newest(folder, "prints-*.json.gz")
    )


def session(path, threads=3):
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.inter_op_num_threads = 1
    return ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])


def embed(recognizer, card):
    """The Tithies picture embedding of a straightened card (DINOv2-small, 384 dimensions, unit length)."""
    w, h = card.size
    s = max(w, h)
    square = Image.new("RGB", (s, s), (127, 127, 127))
    square.paste(card, ((s - w) // 2, (s - h) // 2))
    a = (np.asarray(square.resize((224, 224), Image.BICUBIC), np.float32) / 255 - MEAN) / STD
    out = recognizer.run(None, {recognizer.get_inputs()[0].name: a.transpose(2, 0, 1)[None]})
    v = out[1][0] if len(out) > 1 else out[0][0, 0]  # pooler_output (measured), else the CLS token
    return v / (np.linalg.norm(v) or 1)


def search(vectors, scales, keys, v, k=12):
    """Best k [key, similarity] of an int8 index with one scale per row, scored in chunks."""
    best_i, best_s = [], []
    for start in range(0, len(keys), CHUNK):
        s = (vectors[start : start + CHUNK].astype(np.float32) @ v) * scales[start : start + CHUNK]
        top = np.argpartition(-s, min(k, len(s) - 1))[:k]
        best_i.extend(top + start)
        best_s.extend(s[top])
    order = np.argsort(-np.array(best_s))[:k]
    return [[keys[best_i[i]], round(float(best_s[i]), 4)] for i in order]


class MtgPrints:
    def __init__(self, folder, threads=3, recognizer=None):
        self.detector = session(os.path.join(folder, "card-detector.onnx"), threads)
        self.recognizer = recognizer or session(os.path.join(folder, "card-recognizer.onnx"), threads)
        raw = open(newest(folder, "index-*.bin"), "rb").read()
        assert raw[:4] == b"TSIX", "not a Tithies index"
        n, dims = struct.unpack("<II", raw[8:16])
        self.scales = np.frombuffer(raw, np.float32, n, 32).copy()
        self.vectors = np.frombuffer(raw, np.int8, n * dims, 32 + n * 4).reshape(n, dims).copy()
        prints = json.load(gzip.open(newest(folder, "prints-*.json.gz")))
        cols = prints.get("columns") or []
        sid = cols.index("scryfallId") if "scryfallId" in cols else 0
        self.ids = [row[sid] for row in prints["rows"]]
        assert len(self.ids) == n, "index and prints differ"

    def __len__(self):
        return len(self.ids)

    def corners(self, img):
        """The best card's 4 corners in the photo (px) and the detector's score."""
        w, h = img.size
        k = 768 / max(w, h)
        square = Image.new("RGB", (768, 768), (0, 0, 0))
        square.paste(img.resize((max(1, round(w * k)), max(1, round(h * k))), Image.BILINEAR), (0, 0))
        x = (np.asarray(square, np.float32) / 255).transpose(2, 0, 1)[None]
        heat, offsets = self.detector.run(None, {self.detector.get_inputs()[0].name: x})
        hm = heat[0, 0]
        y0, x0 = np.unravel_index(hm.argmax(), hm.shape)
        cx, cy = x0 * 4 + 2, y0 * 4 + 2
        off = offsets[0, :, y0, x0].reshape(4, 2)
        return np.array([[cx + dx, cy + dy] for dx, dy in off]) / k, float(hm.max())

    @staticmethod
    def straighten(img, pts, w=315, h=440):
        c = pts.mean(0)
        p = pts[np.argsort(np.arctan2(pts[:, 1] - c[1], pts[:, 0] - c[0]))]
        p = np.roll(p, -int(np.argmin(p.sum(1))), 0)  # top-left, top-right, bottom-right, bottom-left
        tl, tr, br, bl = p
        if np.linalg.norm(tr - tl) > np.linalg.norm(bl - tl):  # lying card: turn it upright
            tl, tr, br, bl = bl, tl, tr, br
        quad = (*tl, *bl, *br, *tr)
        return img.transform((w, h), Image.QUAD, tuple(float(v) for v in quad), Image.BICUBIC)

    def match(self, img, crop=False):
        heat = None
        if not crop:
            pts, heat = self.corners(img)
            img = self.straighten(img, pts)
        return {"top": search(self.vectors, self.scales, self.ids, embed(self.recognizer, img)), "heat": None if heat is None else round(heat, 3)}
