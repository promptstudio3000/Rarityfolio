"""The scanner core without PyTorch: onnxruntime + numpy + Pillow (+ safetensors for the 2 small head matrices).
What a Python service on the VPS would run. Models from cc_export.py, index from cc_index.py.

Usage: cc_onnx.py <onnx dir> <weights folder> <index.npz> <POKEMON-COLLECTOR root> <manifest.json> [out.json] [--fp16] [--threads N] [--crop]
  --crop            the photo is already a straightened card (e.g. the live view's 600 x 825 crop, maybe upside down):
                    no detection, the whole image is the card, the orientation head picks the turn
  <onnx dir>        detector.onnx, matcher.onnx (or matcher-fp16.onnx with --fp16), number.onnx
  <weights folder>  the HF snapshot: pipeline.json, models/heads.safetensors, models/number-reader.json
"""
import json, re, sys, time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
from safetensors.numpy import load_file

sys.path.insert(0, str(Path(__file__).parent))
from cc_decide import Catalog, decide, evaluate, twins_of

STRIDE, SIDE = 4, 1280
CANVASES = [(960, 1280), (1280, 960), (1280, 1280)]
W, H = 384, 536
MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)
GRID = ((-0.025, -0.012, 0, 0.012, 0.025), (-0.04, 0, 0.04), (0.92, 1.12))
CODE_RE = re.compile(r"^[0-9A-Z][0-9A-Z/.\-]{1,11}$")


def session(path, threads):
    o = ort.SessionOptions(); o.intra_op_num_threads = threads
    return ort.InferenceSession(str(path), o, providers=["CPUExecutionProvider"])


# ---------------------------------------------------------------- geometry
def persp_coeffs(srcq, dstq):
    a, b = [], []
    for (x, y), (u, v) in zip(srcq, dstq):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); a.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.extend([u, v])
    return np.linalg.solve(np.array(a, float), np.array(b, float)).tolist()


def straighten(img, quad, w=W, h=H):
    return img.transform((w, h), Image.PERSPECTIVE, persp_coeffs([(0, 0), (w, 0), (w, h), (0, h)], quad), Image.BICUBIC)


def rolls(quad):
    c = quad.mean(0)
    q0 = quad[np.argsort(np.arctan2(quad[:, 1] - c[1], quad[:, 0] - c[0]))]
    return [np.roll(q0, -k, axis=0) for k in range(4)]


# ---------------------------------------------------------------- detector
class Detector:
    def __init__(self, path, threads=4, conf=0.2):
        self.s, self.conf = session(path, threads), conf

    def __call__(self, img):
        """PIL photo -> [(score, quad 4x2 in photo px)], best first."""
        w, h = img.size
        gain = SIDE / max(w, h); nw, nh = round(w * gain), round(h * gain)
        fitting = [c for c in CANVASES if c[0] >= nw and c[1] >= nh]
        cw, ch = min(fitting, key=lambda c: c[0] * c[1]) if fitting else (1280, 1280)
        canvas = np.full((ch, cw, 3), 114, np.uint8)
        canvas[:nh, :nw] = np.asarray(img.resize((nw, nh), Image.BILINEAR))
        out = self.s.run(None, {"image": (canvas.transpose(2, 0, 1)[None] / 255.0).astype(np.float32)})[0][0]
        score = out[0]
        cy_, cx_ = np.nonzero(out[12] > 0.1)
        peaks = np.stack([(cx_ + 0.5 + out[13, cy_, cx_]) * STRIDE, (cy_ + 0.5 + out[14, cy_, cx_]) * STRIDE, out[12, cy_, cx_]], 1)
        ys, xs = np.nonzero(score > self.conf)
        found = []
        for i in np.argsort(-score[ys, xs])[:50]:
            y, x = int(ys[i]), int(xs[i]); r = out[1:12, y, x].astype(np.float64)
            cx, cy = (x + 0.5 + r[0]) * STRIDE, (y + 0.5 + r[1]) * STRIDE
            size = float(np.exp(np.clip(r[2], -4, 8))) * STRIDE
            quad = [[cx + r[3 + 2 * k] * size, cy + r[4 + 2 * k] * size] for k in range(4)]
            for k in range(4):
                if len(peaks):
                    d = np.hypot(peaks[:, 0] - quad[k][0], peaks[:, 1] - quad[k][1]); near = np.nonzero(d <= 0.08 * size)[0]
                    if len(near):
                        j = near[np.argmax(peaks[near, 2])]; quad[k] = [float(peaks[j, 0]), float(peaks[j, 1])]
            found.append((float(score[y, x]), np.array(quad, np.float32) / np.array([nw / w, nh / h], np.float32)))
        return found


# ---------------------------------------------------------------- matcher + orientation
class Matcher:
    def __init__(self, path, heads, threads=4):
        self.s = session(path, threads)
        hd = load_file(str(heads))
        self.hidden, self.probe = hd["orient_hidden"].astype(np.float32), hd["orient_probe"].astype(np.float32)

    @staticmethod
    def prep(im):
        w, h = im.size
        nw, nh = (224, int(224 * h / w)) if w <= h else (int(224 * w / h), 224)
        im = im.convert("RGB").resize((nw, nh), Image.BILINEAR)
        l, t = int(round((nw - 224) / 2.0)), int(round((nh - 224) / 2.0))
        return ((np.asarray(im.crop((l, t, l + 224, t + 224)), np.float32) / 255.0 - MEAN) / STD).transpose(2, 0, 1)

    def embed(self, imgs):
        f = self.s.run(None, {"pixels": np.stack([self.prep(i) for i in imgs]).astype(np.float32)})[0].astype(np.float32)
        return f / np.linalg.norm(f, axis=1, keepdims=True)

    def upright(self, f):
        h = np.maximum(f @ self.hidden[:, :-1].T + self.hidden[:, -1], 0)
        lg = h @ self.probe[:, :-1].T + self.probe[:, -1]
        e = np.exp(lg - lg.max(1, keepdims=True))
        return (e / e.sum(1, keepdims=True))[:, 0]

    def orient_embed(self, img, quad, V, margin=0.08, floor=0.90):
        rs = rolls(quad)
        f = self.embed([straighten(img, q) for q in rs])
        up = self.upright(f); best = int(up.argmax())
        top = (f @ V.T).max(1); alt = int(top.argmax())
        if alt != best and top[alt] - top[best] >= margin and top[alt] >= floor:
            best = alt
        return f[best], float(up[best]), rs[best]


# ---------------------------------------------------------------- number reader
def log_softmax(x):
    m = x.max(-1, keepdims=True)
    return x - m - np.log(np.exp(x - m).sum(-1, keepdims=True))


def ctc_logprob(lp, target):
    """lp (V, T, C) log-probabilities, target class ids (no blank) -> (V,) log p(target), as torch's ctc_loss."""
    ext = np.zeros(2 * len(target) + 1, int); ext[1::2] = target
    S, (V, T, _) = len(ext), lp.shape
    skip = np.zeros(S, bool); skip[2:] = (ext[2:] != 0) & (ext[2:] != ext[:-2])
    a = np.full((V, S), -np.inf); a[:, 0] = lp[:, 0, 0]
    if S > 1:
        a[:, 1] = lp[:, 0, ext[1]]
    with np.errstate(invalid="ignore", divide="ignore"):
        for t in range(1, T):
            a1 = np.concatenate([np.full((V, 1), -np.inf), a[:, :-1]], 1)
            a2 = np.concatenate([np.full((V, 2), -np.inf), a[:, :-2]], 1); a2[:, ~skip] = -np.inf
            m = np.maximum(np.maximum(a, a1), a2); m = np.where(np.isinf(m), 0, m)
            a = m + np.log(np.exp(a - m) + np.exp(a1 - m) + np.exp(a2 - m)) + lp[:, t, ext]
    return np.logaddexp(a[:, -1], a[:, -2]) if S > 1 else a[:, -1]


class NumberReader:
    def __init__(self, path, settings, threads=4):
        self.s = session(path, threads)
        st = json.loads(Path(settings).read_text())
        self.charset, (self.sh, self.sw), self.slots = st["charset"], st.get("strip", [48, 384]), st["slots"]
        self.denoms = set(st.get("denominators") or [])

    def logits(self, card):
        g = card.convert("L"); Wc, Hc = g.size; xs = []
        for s in self.slots:
            for dy in GRID[0]:
                for dx in GRID[1]:
                    for sc in GRID[2]:
                        bw, bh = s["w"] * Wc * 1.55 * sc, s["h"] * Hc * 2.1 * sc
                        cx, cy = (s["cx"] + dx) * Wc, (s["cy"] + dy) * Hc
                        strip = g.crop((int(cx - bw / 2), int(cy - bh / 2), int(cx + bw / 2), int(cy + bh / 2)))
                        w = min(self.sw, max(16, int(strip.width * self.sh / max(1, strip.height))))
                        arr = np.full((self.sh, self.sw), 0.5, np.float32)
                        arr[:, :w] = np.asarray(strip.resize((w, self.sh), Image.BICUBIC), np.float32) / 255.0
                        xs.append(arr[None])
        x = np.stack(xs)
        return np.concatenate([self.s.run(None, {"strips": x[i:i + 64]})[0] for i in range(0, len(x), 64)])

    def read(self, lg):
        votes = {}
        lp = log_softmax(lg)
        for j in range(lg.shape[0]):
            out, prev = [], 0
            for t in lg[j].argmax(-1):
                if t and t != prev:
                    out.append(self.charset[t - 1])
                prev = t
            text, conf = "".join(out), float(np.exp(lp[j].max(-1)).mean())
            m = re.fullmatch(r"(\d{1,3})/(\d{1,3})", text)
            nd = (int(m.group(1)), int(m.group(2))) if m and 10 <= int(m.group(2)) <= 300 and 1 <= int(m.group(1)) <= int(m.group(2)) + 60 else None
            key = nd or (text if CODE_RE.fullmatch(text) and any(c.isdigit() for c in text) and len(text) >= 3 else None)
            if key is not None:
                v = votes.setdefault(key, {"text": text, "conf": 0.0, "votes": 0}); v["votes"] += 1; v["conf"] = max(v["conf"], conf)
        if not votes:
            return None
        key, v = max(votes.items(), key=lambda kv: (kv[1]["votes"] + (6 if isinstance(kv[0], tuple) and kv[0][1] in self.denoms else 0)
                                                    + (2 if isinstance(kv[0], tuple) else 0), kv[1]["conf"]))
        nd = key if isinstance(key, tuple) else None
        return {"text": v["text"], "n": nd and nd[0], "d": nd and nd[1], "code": None if nd else v["text"], "votes": v["votes"]}

    def spellings(self, number):
        t = re.sub(r"\s+", "", number or ""); out = {t}
        m = re.fullmatch(r"(\d{1,3})/(\d{1,3})", t)
        if m:
            n, d = m.groups(); out |= {f"{int(n)}/{d}", f"{int(n):0{len(d)}d}/{d}"}
        return [x for x in out if x and all(c in self.charset for c in x)]

    def fit(self, lg, numbers):
        lp = log_softmax(lg.astype(np.float64)); out = {}
        for number in numbers:
            best = None
            for sp in self.spellings(number):
                ll = float(ctc_logprob(lp, [self.charset.index(c) + 1 for c in sp]).max())
                best = ll if best is None else max(best, ll)
            if best is not None:
                out[number] = round(best, 3)
        return out


# ---------------------------------------------------------------- scanner
class OnnxScanner:
    def __init__(self, onnx_dir, folder, index, root, fp16=False, threads=4):
        d, f = Path(onnx_dir), Path(folder)
        z = np.load(index); self.ids, self.V = z["ids"], z["vecs"].astype(np.float32)
        self.catalog = Catalog(root)
        self.det = Detector(d / "detector.onnx", threads)
        self.mat = Matcher(d / ("matcher-fp16.onnx" if fp16 else "matcher.onnx"), f / "models/heads.safetensors", threads)
        self.num = NumberReader(d / "number.onnx", f / "models/number-reader.json", threads)

    def top(self, f, k=10):
        sims = self.V @ f; out, seen = [], set()
        for j in np.argsort(-sims):
            if self.ids[j] not in seen:
                seen.add(self.ids[j]); out.append((str(self.ids[j]), round(float(sims[j]), 4)))
                if len(out) == k:
                    break
        return out

    def scan(self, img, crop=False):
        t = {}; t0 = time.perf_counter()
        found = [] if crop else self.det(img); w, h = img.size
        quad = found[0][1] if found else np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
        t["detect"] = time.perf_counter() - t0; t0 = time.perf_counter()
        f, up, q = self.mat.orient_embed(img, quad, self.V)
        cands = self.top(f)
        t["match"] = time.perf_counter() - t0; t0 = time.perf_counter()
        lg = self.num.logits(straighten(img, q, 960, 1340))
        read = self.num.read(lg)
        need = dict.fromkeys([c for c, _ in cands[:4]] + twins_of(cands, self.catalog))  # the ones decide() looks at
        fits = {c: max(fs.values()) for c in need if (fs := self.num.fit(lg, self.catalog.nd_numbers(c)))}
        t["number"] = time.perf_counter() - t0
        out = {"candidates": cands, "upright_p": round(up, 3), "detected": bool(found) or crop, "read": read, "fits": fits,
               "quad": np.round(q, 1).tolist()}
        out.update(decide(cands, read, fits, self.catalog)); out["t"] = t
        return out


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    threads = int(sys.argv[sys.argv.index("--threads") + 1]) if "--threads" in sys.argv else 4
    if "--threads" in sys.argv:
        args.remove(str(threads))
    onnx_dir, folder, index, root, manifest = args[:5]
    sc = OnnxScanner(onnx_dir, folder, index, root, fp16="--fp16" in sys.argv, threads=threads)
    if "--crop" in sys.argv:
        scan = sc.scan
        sc.scan = lambda img: scan(img, crop=True)
    evaluate(sc, manifest, args[5] if len(args) > 5 else None)
