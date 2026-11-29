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
from cc_decide import MIN_VOTES, Catalog, decide, evaluate, twins_of

STRIDE, SIDE = 4, 1280
CANVASES = [(960, 1280), (1280, 960), (1280, 1280)]
W, H = 384, 536
MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)
GRID = ((-0.025, -0.012, 0, 0.012, 0.025), (-0.04, 0, 0.04), (0.92, 1.12))
# Faster grid for live refinement (3 x 3 x 2 = 18 crops/slot, 40% fewer strips than 30/slot while preserving scale robustness).
FAST_GRID = ((-0.020, 0.0, 0.020), (-0.035, 0.0, 0.035), (0.94, 1.10))
STAGED_SLOTS = 2  # slots read in full by the staged number pass (of the reader's 6)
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


def portrait_rolls(quad):
    """The 2 portrait orientations of a card quad (short edges top/bottom), upright-most first.
    Falls back to all 4 rolls only when the quad looks nearly square."""
    rs = rolls(quad)
    e0 = (np.linalg.norm(rs[0][1] - rs[0][0]) + np.linalg.norm(rs[0][2] - rs[0][3])) * 0.5
    e1 = (np.linalg.norm(rs[0][3] - rs[0][0]) + np.linalg.norm(rs[0][2] - rs[0][1])) * 0.5
    ratio = e0 / max(e1, 1e-3)
    if 0.88 <= ratio <= 1.14:
        return rs
    pair = [rs[0], rs[2]] if e0 < e1 else [rs[1], rs[3]]
    # Prefer the turn whose top edge sits higher in the image (typical right-side-up card).
    pair.sort(key=lambda q: float(q[0, 1] + q[1, 1]))
    return pair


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
        rs = portrait_rolls(quad)
        # Fast path: test the upright-most portrait orientation first (1 ViT pass instead of 4).
        f0 = self.embed([straighten(img, rs[0])])
        up0 = float(self.upright(f0)[0])
        top0 = float((f0 @ V.T).max())
        if len(rs) == 2 and up0 >= 0.65 and top0 >= 0.72:
            return f0[0], up0, rs[0]
        f_rest = self.embed([straighten(img, q) for q in rs[1:]])
        f = np.concatenate([f0, f_rest], axis=0)
        up = self.upright(f); best = int(up.argmax())
        top = (f @ V.T).max(1); alt = int(top.argmax())
        if alt != best and top[alt] - top[best] >= margin and top[alt] >= floor:
            best = alt
        return f[best], float(up[best]), rs[best]


# ---------------------------------------------------------------- language model
# CardCorpus language model (models/language-classifier.onnx, Apache-2.0; their language.py and SPEC.md):
# LCNet-050 over the name bar, the foot and the rules text of the straightened card, stacked 448 wide.
# English and Japanese prints of a card share the painting and the number, so the picture alone cannot
# tell them apart; the index has both (ids "ja-..." for Japanese) and this model picks the language.
LANGS = ["en", "fr", "de", "es", "it", "pt", "ja", "ko", "zh-Hans", "zh-Hant", "th", "id"]
_NAME, _FOOT, _RULES = ((0.0, 0.02, 0.75, 0.11), 80), ((0.0, 0.88, 0.75, 0.99), 80), ((0.04, 0.58, 0.96, 0.84), 176)
LANG_LAYOUTS = {160: ((_NAME, _FOOT), 0.8), 336: ((_NAME, _FOOT, _RULES), 0.95)}  # parts, least share to decide


class LanguageModel:
    def __init__(self, path, threads=2):
        self.s = session(path, threads)
        self.input = self.s.get_inputs()[0]
        self.parts, self.share = LANG_LAYOUTS.get(self.input.shape[2], LANG_LAYOUTS[336])

    def logits(self, card):
        """card: the straightened card, upright (any size; the model's own is 960 x 1340)."""
        w, h = card.size
        parts = [np.asarray(card.crop((int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h))).resize((448, height), Image.BICUBIC), np.float32) / 255
                 for (x0, y0, x1, y1), height in self.parts]
        x = ((np.concatenate(parts, 0) - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)
        return self.s.run(None, {self.input.name: x})[0][0].astype(np.float64)

    def among(self, card, langs):
        """{"language": the one of `langs` holding the model's share (or None), "share", "guess", "confidence"}."""
        lg = self.logits(card); p = np.exp(lg - lg.max())
        held = {l: float(p[LANGS.index(l)]) for l in langs if l in LANGS}
        pick = max(held, key=held.get); share = held[pick] / sum(held.values())
        best = int(lg.argmax())
        return {"language": pick if share >= self.share else None, "share": round(share, 3),
                "guess": LANGS[best], "confidence": round(float(p[best] / p.sum()), 3)}


def languages_of(header):
    """X-Langs "en" or "en,ja" -> the languages a scan may answer in (English when unsure)."""
    return [l for l in ("en", "ja") if l in str(header or "en").split(",")] or ["en"]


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

    def strips(self, g, picks):
        """Grey strips (N, 1, sh, sw) for (slot, dy, dx, scale) picks of a straightened card."""
        Wc, Hc = g.size; xs = []
        for s, dy, dx, sc in picks:
            bw, bh = s["w"] * Wc * 1.55 * sc, s["h"] * Hc * 2.1 * sc
            cx, cy = (s["cx"] + dx) * Wc, (s["cy"] + dy) * Hc
            strip = g.crop((int(cx - bw / 2), int(cy - bh / 2), int(cx + bw / 2), int(cy + bh / 2)))
            w = min(self.sw, max(16, int(strip.width * self.sh / max(1, strip.height))))
            arr = np.full((self.sh, self.sw), 0.5, np.float32)
            arr[:, :w] = np.asarray(strip.resize((w, self.sh), Image.BICUBIC), np.float32) / 255.0
            xs.append(arr[None])
        return np.stack(xs)

    def run(self, x):
        return np.concatenate([self.s.run(None, {"strips": x[i:i + 64]})[0] for i in range(0, len(x), 64)])

    def text(self, row):
        out, prev = [], 0
        for t in row.argmax(-1):
            if t and t != prev:
                out.append(self.charset[t - 1])
            prev = t
        return "".join(out)

    def key(self, text):
        """What a strip's text counts as: (n, d) for a plausible 12/102, the text for a set code, else None."""
        m = re.fullmatch(r"(\d{1,3})/(\d{1,3})", text)
        nd = (int(m.group(1)), int(m.group(2))) if m and 10 <= int(m.group(2)) <= 300 and 1 <= int(m.group(1)) <= int(m.group(2)) + 60 else None
        return nd or (text if CODE_RE.fullmatch(text) and any(c.isdigit() for c in text) and len(text) >= 3 else None)

    def logits(self, card, fast=False, staged=False, keep=STAGED_SLOTS):
        """Logits of the number strips. staged=True looks first with one strip per slot and scale (the
        number is printed in one place: bottom left or bottom right, by era), then reads the whole
        grid only in the `keep` slots that showed something like a number: about a third of the work."""
        g = card.convert("L")
        grid = FAST_GRID if fast else GRID
        full = lambda slots: [(s, dy, dx, sc) for s in slots for dy in grid[0] for dx in grid[1] for sc in grid[2]]
        if not staged:
            return self.run(self.strips(g, full(self.slots)))
        probe = [(s, 0.0, 0.0, sc) for s in self.slots for sc in grid[2]]
        lg = self.run(self.strips(g, probe))
        lp = log_softmax(lg); n = len(grid[2]); ranked = []
        for i, s in enumerate(self.slots):
            rows = range(i * n, (i + 1) * n)
            hits = sum(self.key(self.text(lg[j])) is not None for j in rows)
            conf = max(float(np.exp(lp[j].max(-1)).mean()) for j in rows)
            ranked.append((hits, conf, i))
        ranked.sort(reverse=True)
        picked = [self.slots[i] for _, _, i in ranked[:keep]]
        out = self.run(self.strips(g, full(picked)))
        # The careful (full grid) pass must not lose a number the old way would have read: when the
        # picked slots give no solid read, the remaining slots are read too. The fast pass of the
        # live view skips this: there most unread numbers are simply too small.
        read = None if fast else self.read(out)
        if not fast and (not read or read["votes"] < MIN_VOTES):
            rest = [self.slots[i] for _, _, i in ranked[keep:]]
            if rest:
                out = np.concatenate([out, self.run(self.strips(g, full(rest)))])
        return out

    def read(self, lg):
        votes = {}
        lp = log_softmax(lg)
        for j in range(lg.shape[0]):
            text, conf = self.text(lg[j]), float(np.exp(lp[j].max(-1)).mean())
            key = self.key(text)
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
    def __init__(self, onnx_dir, folder, index, root, fp16=None, threads=4):
        d, f = Path(onnx_dir), Path(folder)
        z = np.load(index); self.ids, self.V = z["ids"], z["vecs"].astype(np.float32)
        self.catalog = Catalog(root)
        self.det = Detector(d / "detector.onnx", threads)
        # Prefer fp16 matcher when present (identical cosine 1.0000, half RAM and faster weights load).
        use_fp16 = (d / "matcher-fp16.onnx").is_file() if fp16 is None else fp16
        mat_path = d / ("matcher-fp16.onnx" if use_fp16 and (d / "matcher-fp16.onnx").is_file() else "matcher.onnx")
        self.mat = Matcher(mat_path, f / "models/heads.safetensors", threads)
        self.num = NumberReader(d / "number.onnx", f / "models/number-reader.json", threads)
        self.ja = np.char.startswith(self.ids.astype(str), "ja-")
        lm = f / "models/language-classifier.onnx"
        self.lang = LanguageModel(lm, min(threads, 2)) if lm.is_file() and self.ja.any() else None

    def pick_language(self, card, langs):
        """(mask over the index or None for every print, language model's answer or None). card: a callable
        returning the straightened upright card (only made when the model runs)."""
        langs = langs or ["en"]
        if not self.ja.any():
            return None, None
        if "ja" not in langs:
            return ~self.ja, None
        if "en" not in langs:
            return self.ja, None
        if self.lang is None:
            return None, None
        info = self.lang.among(card(), langs)
        return {"ja": self.ja, "en": ~self.ja}.get(info["language"]), info

    def top(self, f, k=10, mask=None):
        sims = self.V @ f; out, seen = [], set()
        if mask is not None:
            sims = np.where(mask, sims, -2.0)  # prints of a language left out never come up
        # argpartition avoids sorting all 23k similarities when only top ~20 are needed.
        take = min(len(sims), max(k * 4, 40))
        part = np.argpartition(-sims, take - 1)[:take]
        for j in part[np.argsort(-sims[part])]:
            if sims[j] <= -2.0:
                break
            if self.ids[j] not in seen:
                seen.add(self.ids[j]); out.append((str(self.ids[j]), round(float(sims[j]), 4)))
                if len(out) == k:
                    break
        return out

    def scan(self, img, crop=False, langs=None):
        t = {}; t0 = time.perf_counter()
        found = [] if crop else self.det(img); w, h = img.size
        quad = found[0][1] if found else np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
        t["detect"] = time.perf_counter() - t0
        out = self.identify(img, quad, t=t, langs=langs)
        out["detected"] = bool(found) or crop
        return out

    def identify(self, img, quad, number=True, t=None, fast_number=False, staged=True, langs=None):
        """One card at quad (photo px): picture match, then (number=True) the printed number, then the decision.
        number=False is the live view's quick pass: the picture only, a few times faster, never 'sure' on its own."""
        t = {} if t is None else t; t0 = time.perf_counter()
        f, up, q = self.mat.orient_embed(img, quad, self.V)
        big = []
        card = lambda: big[0] if big else big.append(straighten(img, q, 960, 1340)) or big[0]
        mask, language = self.pick_language(card, langs)
        cands = self.top(f, mask=mask)
        t["match"] = time.perf_counter() - t0; t0 = time.perf_counter()
        read, fits = None, {}
        # Skip the expensive CRNN number reader when the picture does not even look like a known card.
        if number and cands and cands[0][1] >= 0.70:
            lg = self.num.logits(card(), fast=fast_number, staged=staged)
            read = self.num.read(lg)
            need = dict.fromkeys([c for c, _ in cands[:4]] + twins_of(cands, self.catalog))  # the ones decide() looks at
            fits = {c: max(fs.values()) for c in need if (fs := self.num.fit(lg, self.catalog.nd_numbers(c)))}
            t["number"] = time.perf_counter() - t0
        out = {"candidates": cands, "upright_p": round(up, 3), "read": read, "fits": fits, "quad": np.round(q, 1).tolist(),
               "px": round(float(max(np.linalg.norm(q[0] - q[3]), np.linalg.norm(q[1] - q[2]), np.linalg.norm(q[0] - q[1])))), "number": number}
        out.update(decide(cands, read, fits, self.catalog)); out["t"] = t
        if language:
            out["language"] = language
        # Did the printed number confirm the pick? (True / False / None = not read)
        out["read_ok"] = self.catalog.matches(out["card"], read) if out["decision"] == "auto" and read and read["votes"] >= MIN_VOTES else None
        return out

    def embed_crops(self, imgs, margin=0.08, floor=0.90, langs=None):
        """Batched picture match for already-straightened portrait crops (live view fast path).
        Runs one batched ViT pass at 0 deg; only cards with low uprightness/similarity get a 180 deg pass."""
        if not imgs:
            return []
        t0 = time.perf_counter()
        f0 = self.mat.embed(imgs)
        up0 = self.mat.upright(f0)
        top0 = (f0 @ self.V.T).max(1)
        need_flip = [i for i in range(len(imgs)) if up0[i] < 0.65 or top0[i] < 0.72]
        f = f0.copy(); up = up0.copy(); flipped = [False] * len(imgs)
        if need_flip:
            f1 = self.mat.embed([imgs[i].rotate(180) for i in need_flip])
            up1 = self.mat.upright(f1)
            top1 = (f1 @ self.V.T).max(1)
            for k, i in enumerate(need_flip):
                use1 = up1[k] > up0[i]
                if not use1 and top1[k] - top0[i] >= margin and top1[k] >= floor:
                    use1 = True
                elif use1 and top0[i] - top1[k] >= margin and top0[i] >= floor:
                    use1 = False
                if use1:
                    f[i], up[i], flipped[i] = f1[k], up1[k], True
        dt = time.perf_counter() - t0
        results = []
        for i in range(len(imgs)):
            mask, language = self.pick_language(lambda: imgs[i].rotate(180) if flipped[i] else imgs[i], langs)
            cands = self.top(f[i], mask=mask)
            dec = decide(cands, None, {}, self.catalog)
            twins = twins_of(cands, self.catalog) if cands and cands[0][1] >= 0.70 else []
            gap = cands[0][1] - (cands[1][1] if len(cands) > 1 else 0) if cands else 0
            need_number = bool(cands and cands[0][1] >= 0.70 and (len(twins) > 1 or dec["decision"] != "auto" or gap < 0.08 or cands[0][1] < 0.86))
            results.append({
                "candidates": cands,
                "upright_p": round(float(up[i]), 3),
                "flipped": flipped[i],
                "need_number": need_number,
                "read": None,
                "fits": {},
                "px": max(imgs[i].size),
                "number": False,
                "read_ok": None,
                "t": {"match": round(dt / len(imgs), 4)},
                **({"language": language} if language else {}),
                **dec,
            })
        return results

    def read_number_for(self, img, cands, flipped=False, fast=True, staged=True, langs=None):
        """Second-stage number confirmation on a straightened crop WITHOUT re-running DINOv3."""
        t0 = time.perf_counter()
        ja = "ja" in (langs or ["en"])
        cands = [(str(cid), float(sim)) for cid, sim in cands if cid and (ja or not str(cid).startswith("ja-"))]
        if not cands or cands[0][1] < 0.70:
            return {"candidates": cands, "read": None, "fits": {}, "number": True, "read_ok": None, "decision": "none", "why": "no known card"}
        card = img.rotate(180) if flipped else img
        if card.size != (960, 1340):
            card = card.resize((960, 1340), Image.BICUBIC)
        lg = self.num.logits(card, fast=fast, staged=staged)
        read = self.num.read(lg)
        need = dict.fromkeys([c for c, _ in cands[:4]] + twins_of(cands, self.catalog))
        fits = {c: max(fs.values()) for c in need if (fs := self.num.fit(lg, self.catalog.nd_numbers(c)))}
        out = {"candidates": cands, "read": read, "fits": fits, "px": max(img.size), "number": True, "t": {"number": round(time.perf_counter() - t0, 4)}}
        out.update(decide(cands, read, fits, self.catalog))
        out["read_ok"] = self.catalog.matches(out["card"], read) if out["decision"] == "auto" and read and read["votes"] >= MIN_VOTES else None
        return out

    def cards(self, img, min_score=0.3):
        """Every card in a photo of a table: [(score, quad)], best first, one quad per card."""
        kept = []
        for score, quad in self.det(img):
            if score < min_score:
                continue
            c = quad.mean(0); side = min(np.linalg.norm(quad[0] - quad[1]), np.linalg.norm(quad[1] - quad[2]))
            if any(np.linalg.norm(c - k.mean(0)) < 0.35 * side for _, k in kept):
                continue
            kept.append((score, quad))
        return kept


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
