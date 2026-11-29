"""Collector-number reader from the CardCorpus Scanner (CRNN + CTC, Apache-2.0), our re-implementation of
cardcorpus_scanner/number_reader.py @ 32185a9: free read by votes over 180 strips, and the constrained read
(`fit`): how well the strips show each candidate's printed number.
"""
import json, re
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from safetensors.torch import load_file

GRID = ((-0.025, -0.012, 0, 0.012, 0.025), (-0.04, 0, 0.04), (0.92, 1.12))
CODE_RE = re.compile(r"^[0-9A-Z][0-9A-Z/.\-]{1,11}$")


def parse_nd(s):
    m = re.fullmatch(r"(\d{1,3})/(\d{1,3})", s)
    if not m:
        return None
    n, d = int(m.group(1)), int(m.group(2))
    return (n, d) if 10 <= d <= 300 and 1 <= n <= d + 60 else None


class CRNN(nn.Module):
    def __init__(self, ncls):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(1, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(32, 64, 3, padding=1), nn.BatchNorm2d(64), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(64, 128, 3, padding=1), nn.BatchNorm2d(128), nn.ReLU(), nn.MaxPool2d((2, 1)),
            nn.Conv2d(128, 128, 3, padding=1), nn.BatchNorm2d(128), nn.ReLU(), nn.MaxPool2d((2, 1)))
        self.proj = nn.Linear(128 * 3, 192)
        self.rnn = nn.LSTM(192, 128, num_layers=2, bidirectional=True, batch_first=True)
        self.head = nn.Linear(256, ncls)

    def forward(self, x):
        f = self.conv(x)
        b, c, h, w = f.shape
        f, _ = self.rnn(self.proj(f.permute(0, 3, 1, 2).reshape(b, w, c * h)))
        return self.head(f)


class NumberReader:
    def __init__(self, folder, device="cpu"):
        s = json.loads((Path(folder) / "models/number-reader.json").read_text())
        self.charset, (self.sh, self.sw), self.slots = s["charset"], s.get("strip", [48, 384]), s["slots"]
        self.denoms = set(s.get("denominators") or [])
        self.model = CRNN(len(self.charset) + 1)
        self.model.load_state_dict(load_file(str(Path(folder) / "models/number-reader.safetensors")))
        self.model.eval().to(device); self.device = device

    def _tensor(self, strip):
        w = min(self.sw, max(16, int(strip.width * self.sh / max(1, strip.height))))
        arr = np.full((self.sh, self.sw), 0.5, np.float32)
        arr[:, :w] = np.asarray(strip.resize((w, self.sh), Image.BICUBIC), np.float32) / 255.0
        return torch.from_numpy(arr)[None]

    @torch.no_grad()
    def logits(self, card):
        """Upright card (PIL, 960 x 1340) -> (180, 96, classes)."""
        g = card.convert("L"); W, H = g.size
        xs = []
        for s in self.slots:
            for dy in GRID[0]:
                for dx in GRID[1]:
                    for sc in GRID[2]:
                        bw, bh = s["w"] * W * 1.55 * sc, s["h"] * H * 2.1 * sc
                        cx, cy = (s["cx"] + dx) * W, (s["cy"] + dy) * H
                        xs.append(self._tensor(g.crop((int(cx - bw / 2), int(cy - bh / 2), int(cx + bw / 2), int(cy + bh / 2)))))
        x = torch.stack(xs).to(self.device)
        return torch.cat([self.model(x[i:i + 64]).float().cpu() for i in range(0, len(x), 64)])

    def _decode(self, lg):
        out, prev = [], 0
        for t in lg.argmax(-1).tolist():
            if t and t != prev:
                out.append(self.charset[t - 1])
            prev = t
        return "".join(out), lg.softmax(-1).max(-1).values.mean().item()

    def read(self, lg):
        """Free read: the parse most strips agree on -> {text, n, d, code, votes} or None."""
        votes = {}
        for j in range(lg.shape[0]):
            text, conf = self._decode(lg[j])
            nd = parse_nd(text)
            key = nd if nd else (text if CODE_RE.fullmatch(text) and any(c.isdigit() for c in text) and len(text) >= 3 else None)
            if key is not None:
                v = votes.setdefault(key, {"text": text, "conf": 0.0, "votes": 0})
                v["votes"] += 1; v["conf"] = max(v["conf"], conf)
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
        """{printed number: CTC log-likelihood of the best strip showing it}."""
        lp = lg.log_softmax(-1).permute(1, 0, 2); T, V = lp.shape[:2]; out = {}
        for number in numbers:
            best = None
            for sp in self.spellings(number):
                tgt = torch.tensor([self.charset.index(c) + 1 for c in sp])
                nll = F.ctc_loss(lp, tgt.repeat(V, 1), torch.full((V,), T, dtype=torch.long),
                                 torch.full((V,), len(tgt), dtype=torch.long), reduction="none")
                best = max(best if best is not None else -1e9, float(-nll.min()))
            if best is not None:
                out[number] = round(best, 3)
        return out
