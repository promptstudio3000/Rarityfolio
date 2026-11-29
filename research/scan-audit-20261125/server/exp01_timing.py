"""Server-side micro-benchmarks (Apple M1 Pro, shared and loaded machine: min and median of N runs are both reported)."""
import base64, subprocess
from lib import *
import onnxruntime as ort

def bench(fn, reps=7, warm=1):
    for _ in range(warm): fn()
    ts = []
    for _ in range(reps):
        t0 = time.perf_counter(); fn(); ts.append((time.perf_counter() - t0) * 1000)
    return round(min(ts), 1), round(float(np.median(ts)), 1)

def sess(path, threads, spin=None, extra=None):
    o = ort.SessionOptions(); o.intra_op_num_threads = threads
    if spin is not None: o.add_session_config_entry('session.intra_op.allow_spinning', spin)
    for k, v in (extra or {}).items(): o.add_session_config_entry(k, v)
    return ort.InferenceSession(path, o, providers=['CPUExecutionProvider'])

res = {}
rng = np.random.default_rng(0)
x12 = rng.standard_normal((12, 3, 224, 224)).astype(np.float32)
print('load', os.getloadavg())
# ---- matcher: fp16 vs fp32, threads, batch
for name in ('matcher-fp16', 'matcher'):
    for th in (1, 3):
        s = sess(f'{CC}/onnx/{name}.onnx', th)
        for b in (1, 2, 3, 6, 12):
            mn, md = bench(lambda: s.run(None, {'pixels': x12[:b]}), reps=6)
            res[f'{name} t{th} b{b}'] = (mn, md, round(mn / b, 1))
            print(f'{name:13} threads={th} batch={b:2}  min {mn:7.1f} ms  median {md:7.1f} ms  per-crop(min) {mn / b:6.1f} ms', flush=True)
# ---- spinning off (shared CPU, CPUQuota=300%)
for spin in ('1', '0'):
    s = sess(f'{CC}/onnx/matcher-fp16.onnx', 3, spin=spin)
    mn, md = bench(lambda: s.run(None, {'pixels': x12[:3]}), reps=6)
    print(f'matcher-fp16 threads=3 batch=3 allow_spinning={spin}: min {mn} median {md}', flush=True)
    res[f'spin{spin}'] = (mn, md)
print('load', os.getloadavg())
# ---- index search
z = np.load(CC + '/catalog-cc.npz'); V = z['vecs'].astype(np.float32); f = V[123] + 0.05 * rng.standard_normal(512).astype(np.float32); f /= np.linalg.norm(f)
F3 = np.stack([f, f, f])
print('V@f', bench(lambda: V @ f, 30), ' f3@V.T max', bench(lambda: (F3 @ V.T).max(1), 30), ' argpartition', bench(lambda: np.argpartition(-(V @ f), 39)[:40], 30))
res['V@f'] = bench(lambda: V @ f, 30)
V16 = z['vecs']
print('V(fp16)@f (no BLAS)', bench(lambda: V16 @ f.astype(np.float16), 3))
# ---- number reader
num = NumberReader(f'{CC}/onnx/number.onnx', f'{CC}/models/number-reader.json', 3)
sc_cat = Catalog(REPO)
img = load(MAN[13]['file'])   # umbreon vmax
det = Detector(f'{CC}/onnx/detector.onnx', 3)
t0 = time.perf_counter(); found = det(img); print('detector 1280 first call ms', round((time.perf_counter() - t0) * 1000))
print('detector 1280 t3', bench(lambda: det(img), 6))
q = portrait_rolls(found[0][1])[0]
print('straighten 960x1340 bicubic', bench(lambda: straighten(img, q, 960, 1340), 6))
card = straighten(img, q, 960, 1340)
c640 = card.resize((640, 890), Image.BICUBIC)
print('resize 640x890->960x1340 bicubic', bench(lambda: c640.resize((960, 1340), Image.BICUBIC), 10))
for th in (1, 3):
    num.s = sess(f'{CC}/onnx/number.onnx', th)
    for fast in (True, False):
        mn, md = bench(lambda: num.logits(card, fast=fast), 5)
        n = 108 if fast else 180
        print(f'number logits threads={th} strips={n}: min {mn} median {md} per-strip(min) {mn / n:.2f} ms', flush=True)
        res[f'num t{th} n{n}'] = (mn, md)
# split: strip preparation vs model
import cProfile
g = card.convert('L')
def prep_only(fast=True):
    Wc, Hc = g.size; xs = []
    grid = cc_onnx.FAST_GRID if fast else cc_onnx.GRID
    for s_ in num.slots:
        for dy in grid[0]:
            for dx in grid[1]:
                for sc_ in grid[2]:
                    bw, bh = s_['w'] * Wc * 1.55 * sc_, s_['h'] * Hc * 2.1 * sc_
                    cx, cy = (s_['cx'] + dx) * Wc, (s_['cy'] + dy) * Hc
                    strip = g.crop((int(cx - bw / 2), int(cy - bh / 2), int(cx + bw / 2), int(cy + bh / 2)))
                    w = min(num.sw, max(16, int(strip.width * num.sh / max(1, strip.height))))
                    arr = np.full((num.sh, num.sw), 0.5, np.float32)
                    arr[:, :w] = np.asarray(strip.resize((w, num.sh), Image.BICUBIC), np.float32) / 255.0
                    xs.append(arr[None])
    return np.stack(xs)
print('strip prep 108 (PIL crops+resize)', bench(lambda: prep_only(True), 6), ' 180', bench(lambda: prep_only(False), 4))
X = prep_only(True)
num.s = sess(f'{CC}/onnx/number.onnx', 3)
print('CRNN model only 108 strips: chunks of 64', bench(lambda: [num.s.run(None, {'strips': X[i:i + 64]}) for i in range(0, 108, 64)], 5), ' one batch 108', bench(lambda: num.s.run(None, {'strips': X}), 5), ' batch 18', bench(lambda: num.s.run(None, {'strips': X[:18]}), 8))
s1 = sess(f'{CC}/onnx/number.onnx', 1)
print('CRNN 1 thread batch 18', bench(lambda: s1.run(None, {'strips': X[:18]}), 8), ' batch 1', bench(lambda: s1.run(None, {'strips': X[:1]}), 10))
lg = num.logits(card, fast=True)
print('read()', bench(lambda: num.read(lg), 6), ' read ->', num.read(lg))
cands = ['swsh7-215', 'sv02-263', 'swsh7-95', 'swsh7-94']
print('fit 4 cands', bench(lambda: {c: num.fit(lg, sc_cat.nd_numbers(c)) for c in cands}, 5), {c: sc_cat.nd_numbers(c) for c in cands})
# ---- transport / decode
def jb(im, q):
    b = io.BytesIO(); im.save(b, 'JPEG', quality=q); return b.getvalue()
c256 = card.resize((256, 358), Image.BILINEAR); j256 = jb(c256, 80); j640 = jb(c640, 86)
print('bytes 256x358 q80', len(j256), ' 640x890 q86', len(j640), ' 960x1340 q86', len(jb(card, 86)))
b3 = json.dumps({'crops': [base64.b64encode(j256).decode()] * 3}).encode()
print('json+b64 decode 3 crops', bench(lambda: [base64.b64decode(b) for b in json.loads(b3)['crops']], 50), ' PIL decode 256', bench(lambda: Image.open(io.BytesIO(j256)).convert('RGB'), 30), ' PIL decode 640', bench(lambda: Image.open(io.BytesIO(j640)).convert('RGB'), 30))
print('Matcher.prep', bench(lambda: Matcher.prep(c256), 30))
big = img.resize((960, 1280), Image.BILINEAR); jbig = jb(big, 86)
print('photo 960x1280 q86 bytes', len(jbig), ' decode', bench(lambda: Image.open(io.BytesIO(jbig)).convert('RGB'), 10))
# ---- detector at 640, 1 thread (native reference for the on-device WASM path)
d1 = sess(f'{CC}/onnx/detector.onnx', 1)
x = rng.random((1, 3, 640, 480)).astype(np.float32)
print('detector 640x480 native 1 thread', bench(lambda: d1.run(None, {'image': x}), 8))
x = rng.random((1, 3, 640, 384)).astype(np.float32)
print('detector 640x384 native 1 thread', bench(lambda: d1.run(None, {'image': x}), 8))
print('load', os.getloadavg())
json.dump(res, open(OUT + '/exp01.json', 'w'), indent=1)
