"""ONNX export of the CardCorpus detector, matcher and number reader, with an int8 matcher and parity checks.
Usage: cc_export.py <weights folder> <out dir>

  detector.onnx       (1, 3, H, W) RGB in [0, 1], H, W multiples of 32 -> (1, 15, H/4, W/4)   decode in JS/Python
  matcher.onnx        (N, 3, 224, 224) ImageNet-normalised -> (N, 512) unnormalised            fp32
  matcher-int8.onnx   the same, weights int8 (dynamic quantisation)
  number.onnx         (N, 1, 48, 384) grey in [0, 1] -> (N, 96, 41) logits
The matcher's attention is clamped as upstream's `clamped_attention` so fp16 runtimes don't overflow.
"""
import math, sys, time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

sys.path.insert(0, str(Path(__file__).parent))
from cc_models import Detector, Matcher
from cc_number import NumberReader

folder, out = sys.argv[1], Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
LIMIT = 64000.0


def clamped_sdpa(q, k, v, attn_mask=None, dropout_p=0.0, is_causal=False, scale=None, enable_gqa=False):
    s = scale if scale is not None else 1 / math.sqrt(q.shape[-1])
    logits = ((q * (s / 16)) @ (k / 16).transpose(-2, -1)).clamp(-LIMIT / 256, LIMIT / 256) * 256
    return logits.softmax(dim=-1) @ v


class MatcherNet(nn.Module):
    def __init__(self, m):
        super().__init__(); self.backbone, self.proj = m.backbone, m.proj

    def forward(self, x):
        return self.proj(self.backbone(x))


def export(model, args, path, names, dyn):
    torch.onnx.export(model, args, str(path), input_names=names[:1], output_names=names[1:], dynamic_axes=dyn,
                      opset_version=17, dynamo=False)
    print("wrote", path, f"{path.stat().st_size / 1e6:.1f} MB")


det, mat, num = Detector(folder), Matcher(folder), NumberReader(folder)
export(det.model, (torch.rand(1, 3, 1280, 960),), out / "detector.onnx", ["image", "out"],
       {"image": {2: "h", 3: "w"}, "out": {2: "h4", 3: "w4"}})
orig = F.scaled_dot_product_attention
F.scaled_dot_product_attention = clamped_sdpa
try:
    export(MatcherNet(mat).eval(), (torch.randn(2, 3, 224, 224),), out / "matcher.onnx", ["pixels", "embedding"],
           {"pixels": {0: "n"}, "embedding": {0: "n"}})
finally:
    F.scaled_dot_product_attention = orig
export(num.model, (torch.rand(2, 1, 48, 384),), out / "number.onnx", ["strips", "logits"],
       {"strips": {0: "n"}, "logits": {0: "n"}})

from onnxruntime.quantization import QuantType, quantize_dynamic
quantize_dynamic(str(out / "matcher.onnx"), str(out / "matcher-int8.onnx"), weight_type=QuantType.QInt8)
print("wrote", out / "matcher-int8.onnx", f"{(out / 'matcher-int8.onnx').stat().st_size / 1e6:.1f} MB")

# parity and CPU speed (4 threads, one image)
import onnxruntime as ort
o = ort.SessionOptions(); o.intra_op_num_threads = 4
x = torch.randn(4, 3, 224, 224)
with torch.no_grad():
    ref = F.normalize(MatcherNet(mat)(x), dim=-1).numpy()
for name in ("matcher.onnx", "matcher-int8.onnx"):
    s = ort.InferenceSession(str(out / name), o, providers=["CPUExecutionProvider"])
    y = s.run(None, {"pixels": x.numpy()})[0]; y /= np.linalg.norm(y, axis=1, keepdims=True)
    t = time.perf_counter()
    for _ in range(5):
        s.run(None, {"pixels": x[:1].numpy()})
    print(name, "cosine to torch", np.round((y * ref).sum(1), 4), f"{(time.perf_counter() - t) / 5 * 1000:.0f} ms/img")
s = ort.InferenceSession(str(out / "detector.onnx"), o, providers=["CPUExecutionProvider"])
img = torch.rand(1, 3, 1280, 960)
with torch.no_grad():
    ref = det.model(img).numpy()
t = time.perf_counter(); y = s.run(None, {"image": img.numpy()})[0]
print("detector max abs diff", float(np.abs(y - ref).max()), f"{(time.perf_counter() - t) * 1000:.0f} ms")
s = ort.InferenceSession(str(out / "number.onnx"), o, providers=["CPUExecutionProvider"])
st = torch.rand(180, 1, 48, 384)
with torch.no_grad():
    ref = num.model(st).numpy()
t = time.perf_counter(); y = s.run(None, {"strips": st.numpy()})[0]
print("number max abs diff", float(np.abs(y - ref).max()), f"{(time.perf_counter() - t) * 1000:.0f} ms / 180 strips")
