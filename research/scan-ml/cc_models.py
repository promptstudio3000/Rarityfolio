"""Minimal inference for the CardCorpus Scanner models (https://huggingface.co/cardcorpus/pokemon-card-scanner).

Our own re-implementation from the published SPEC.md and model definitions (Apache-2.0,
github.com/cardcorpus/pokemon-card-scanner @ 32185a9); the upstream package is not installed or run.
Only the parts the "Shazam" layer needs:

  detector  QuadDet (MobileNetV4-small + FPN): the card's four corners in a photo     Apache-2.0
  matcher   DINOv3 ViT-S/16 fine-tune + linear 384 -> 512: the card's fingerprint    DINOv3 License
  heads     orientation head (which of the 4 turns is upright)                        Apache-2.0

Weights folder = a snapshot of the HF repo (models/*.safetensors, pipeline.json).
"""
import json, math
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from safetensors.torch import load_file

# ---------------------------------------------------------------- detector (QuadDet)
STRIDE, SIDE = 4, 1280
CANVASES = [(960, 1280), (1280, 960), (1280, 1280)]  # (w, h)


class ConvBN(nn.Sequential):
    def __init__(self, cin, cout, k=1, groups=1, act=True):
        super().__init__(nn.Conv2d(cin, cout, k, padding=k // 2, groups=groups, bias=False),
                         nn.BatchNorm2d(cout), nn.ReLU(inplace=True) if act else nn.Identity())


class SepBlock(nn.Module):
    def __init__(self, c, k=3):
        super().__init__()
        self.dw = ConvBN(c, c, k, groups=c, act=False)
        self.pw = ConvBN(c, c, 1)

    def forward(self, x):
        return x + self.pw(self.dw(x))


class Context(nn.Module):
    def __init__(self, c):
        super().__init__()
        self.pool = nn.MaxPool2d(5, 1, 2)
        self.mix = ConvBN(4 * c, c)

    def forward(self, x):
        a = self.pool(x); b = self.pool(a)
        return self.mix(torch.cat([x, a, b, self.pool(b)], 1))


class QuadDet(nn.Module):
    def __init__(self, backbone="mobilenetv4_conv_small", width=64, head_blocks=2, corners=True, **_):
        super().__init__()
        import timm
        self.backbone = timm.create_model(backbone, features_only=True, out_indices=(1, 2, 3, 4), pretrained=False)
        chans = self.backbone.feature_info.channels()
        self.lateral = nn.ModuleList(ConvBN(c, width) for c in chans)
        self.context = Context(width)
        self.smooth = nn.ModuleList(SepBlock(width, 5) for _ in chans[:-1])
        self.head = nn.Sequential(*[SepBlock(width, 5) for _ in range(head_blocks)])
        self.heat = nn.Conv2d(width, 1, 1)
        self.reg = nn.Conv2d(width, 11, 1)
        self.corner = nn.Conv2d(width, 3, 1) if corners else None

    def forward(self, x):
        """(B, 15, H/4, W/4): peak score, 11 regression values, corner peak score, 2 corner offsets."""
        feats = self.backbone(x)
        p = self.context(self.lateral[-1](feats[-1]))
        for i in range(len(feats) - 2, -1, -1):
            p = self.smooth[i](self.lateral[i](feats[i]) + F.interpolate(p, scale_factor=2.0, mode="nearest"))
        y = self.head(p)
        heat, reg, corner = self.heat(y), self.reg(y), self.corner(y)
        score = torch.sigmoid(heat)
        peak = (F.max_pool2d(score, 3, 1, 1) == score).to(score.dtype)
        cs = torch.sigmoid(corner[:, :1])
        cpeak = (F.max_pool2d(cs, 3, 1, 1) == cs).to(cs.dtype)
        return torch.cat([score * peak, reg, cs * cpeak, corner[:, 1:]], 1)


def fit_canvas(img):
    """uint8 RGB photo -> (canvas, (gx, gy)): long side 1280 at the top left of the smallest canvas, grey 114."""
    import cv2
    h, w = img.shape[:2]
    gain = SIDE / max(h, w)
    nw, nh = round(w * gain), round(h * gain)
    fitting = [c for c in CANVASES if c[0] >= nw and c[1] >= nh]
    cw, ch = min(fitting, key=lambda c: c[0] * c[1]) if fitting else (1280, 1280)
    canvas = np.full((ch, cw, 3), 114, np.uint8)
    canvas[:nh, :nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    return canvas, (nw / w, nh / h)


def decode(out, conf=0.2, top=50, corner_conf=0.1, snap=0.08):
    """(15, h, w) -> [(score, quad 4x2 canvas px)], best first; corners snap to nearby corner peaks."""
    score = out[0]
    cy_, cx_ = np.nonzero(out[12] > corner_conf)
    peaks = np.stack([(cx_ + 0.5 + out[13, cy_, cx_]) * STRIDE, (cy_ + 0.5 + out[14, cy_, cx_]) * STRIDE, out[12, cy_, cx_]], 1)
    ys, xs = np.nonzero(score > conf)
    order = np.argsort(-score[ys, xs])[:top]
    found = []
    for i in order:
        y, x = int(ys[i]), int(xs[i])
        r = out[1:12, y, x].astype(np.float64)
        cx, cy = (x + 0.5 + r[0]) * STRIDE, (y + 0.5 + r[1]) * STRIDE
        size = float(np.exp(np.clip(r[2], -4, 8))) * STRIDE
        quad = [[cx + r[3 + 2 * k] * size, cy + r[4 + 2 * k] * size] for k in range(4)]
        if len(peaks):
            for k in range(4):
                d = np.hypot(peaks[:, 0] - quad[k][0], peaks[:, 1] - quad[k][1])
                near = np.nonzero(d <= snap * size)[0]
                if len(near):
                    j = near[np.argmax(peaks[near, 2])]
                    quad[k] = [float(peaks[j, 0]), float(peaks[j, 1])]
        found.append((float(score[y, x]), np.array(quad, np.float32)))
    return found


def poly_area(q):
    x, y = q[:, 0], q[:, 1]
    return 0.5 * abs(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1)))


class Detector:
    def __init__(self, folder, device="cpu", conf=0.2):
        cfg = json.loads((Path(folder) / "pipeline.json").read_text())["detector"]
        self.model = QuadDet(**cfg["model"])
        self.model.load_state_dict(load_file(str(Path(folder) / "models/detector.safetensors")))
        self.model.to(device).eval()
        self.device, self.conf = device, conf

    @torch.no_grad()
    def __call__(self, rgb):
        """uint8 RGB photo -> [(score, quad in photo px)], best first. A single-card scan keeps the first one
        that isn't mostly inside a more confident box (the art window can look like a card)."""
        canvas, (gx, gy) = fit_canvas(rgb)
        x = torch.from_numpy(canvas).permute(2, 0, 1)[None].float().div(255).to(self.device)
        out = self.model(x)[0].float().cpu().numpy()
        return [(s, q / np.array([gx, gy], np.float32)) for s, q in decode(out, self.conf)]


# ---------------------------------------------------------------- matcher + orientation
W, H = 384, 536  # straightened card for the matcher


def persp_coeffs(srcq, dstq):
    a, b = [], []
    for (x, y), (u, v) in zip(srcq, dstq):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); a.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.extend([u, v])
    return np.linalg.solve(np.array(a, float), np.array(b, float)).tolist()


def straighten(img, quad, w=W, h=H):
    """PIL photo + corners (card's top left first, clockwise) -> upright card w x h."""
    return img.transform((w, h), Image.PERSPECTIVE, persp_coeffs([(0, 0), (w, 0), (w, h), (0, h)], quad), Image.BICUBIC)


def rolls(quad):
    """The 4 ways the corners can start: ordered clockwise (atan2 ascending in image coords)."""
    c = quad.mean(0)
    q0 = quad[np.argsort(np.arctan2(quad[:, 1] - c[1], quad[:, 0] - c[0]))]
    return [np.roll(q0, -k, axis=0) for k in range(4)]


LOGIT_LIMIT = 64000.0


def clamped_sdpa(q, k, v, attn_mask=None, dropout_p=0.0, is_causal=False, scale=None, enable_gqa=False):
    """Attention with q.k clamped to +-64,000 as upstream's `tower.clamped_attention` (pipeline.json
    `embedder.logit_limit`): the index was built this way, and 16-bit runtimes don't overflow."""
    s = scale if scale is not None else 1 / math.sqrt(q.shape[-1])
    logits = ((q * (s / 16)) @ (k / 16).transpose(-2, -1)).clamp(-LOGIT_LIMIT / 256, LOGIT_LIMIT / 256) * 256
    return logits.softmax(dim=-1) @ v


class Matcher:
    MEAN = np.array([0.485, 0.456, 0.406], np.float32)
    STD = np.array([0.229, 0.224, 0.225], np.float32)

    def __init__(self, folder, device="cpu"):
        import timm
        folder = Path(folder)
        spec = json.loads((folder / "pipeline.json").read_text())["embedder"]
        self.size = spec["size"]
        backbone = timm.create_model(spec["arch"], pretrained=False, img_size=(self.size, self.size), num_classes=0)
        self.backbone, self.proj = backbone, nn.Linear(spec["projection"], spec["dim"], bias=False)
        sd = load_file(str(folder / "models/matcher.safetensors"))
        self.backbone.load_state_dict({k[9:]: v for k, v in sd.items() if k.startswith("backbone.")})
        self.proj.load_state_dict({k[5:]: v for k, v in sd.items() if k.startswith("proj.")})
        self.backbone.to(device).eval(); self.proj.to(device).eval()
        heads = load_file(str(folder / "models/heads.safetensors"))
        self.orient_hidden, self.orient_probe = heads["orient_hidden"].float(), heads["orient_probe"].float()
        self.back_proto = heads["back_prototype"].float()
        self.device = device

    def prep(self, im):
        """Shorter side -> 224 (antialiased bilinear), centre square, ImageNet mean/std (as torchvision)."""
        im = im.convert("RGB")
        w, h = im.size
        # torchvision Resize(int): short side = size, long side truncated
        nw, nh = (self.size, int(self.size * h / w)) if w <= h else (int(self.size * w / h), self.size)
        im = im.resize((nw, nh), Image.BILINEAR)
        l, t = int(round((nw - self.size) / 2.0)), int(round((nh - self.size) / 2.0))
        im = im.crop((l, t, l + self.size, t + self.size))
        a = (np.asarray(im, np.float32) / 255.0 - self.MEAN) / self.STD
        return torch.from_numpy(a.transpose(2, 0, 1))

    @torch.no_grad()
    def embed(self, imgs):
        x = torch.stack([self.prep(i) for i in imgs]).to(self.device)
        orig = F.scaled_dot_product_attention
        F.scaled_dot_product_attention = clamped_sdpa
        try:
            f = self.proj(self.backbone(x))
        finally:
            F.scaled_dot_product_attention = orig
        return F.normalize(f, dim=-1).float().cpu()

    def upright(self, feats):
        h = (feats @ self.orient_hidden[:, :-1].T + self.orient_hidden[:, -1]).clamp(min=0)
        return torch.softmax(h @ self.orient_probe[:, :-1].T + self.orient_probe[:, -1], dim=1)[:, 0]

    def orient_embed(self, img, quad, index=None, margin=0.08, floor=0.90):
        """Straighten in all 4 turns, keep the one the head finds upright (or one whose best index match is
        clearly better). -> (crop, fingerprint, P(upright))."""
        rs = rolls(quad)
        crops = [straighten(img, q) for q in rs]
        feats = self.embed(crops)
        up = self.upright(feats)
        best = int(up.argmax())
        if index is not None:
            top = (feats @ index.T).max(dim=1).values
            alt = int(top.argmax())
            if alt != best and top[alt] - top[best] >= margin and top[alt] >= floor:
                best = alt
        return crops[best], feats[best], float(up[best]), rs[best]
