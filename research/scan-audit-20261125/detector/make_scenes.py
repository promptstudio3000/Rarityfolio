"""Build straightened card stickers from the 25 real test photos (reference detection at 1280), then composite synthetic
'table' frames with exactly known corner positions. Output: scenes/*.npy (uint8 RGB) + scenes.json (GT quads in px)."""
import os, sys, json, glob
import numpy as np, cv2
sys.path.insert(0, os.environ['S'])
from qd import make_session, detect
REPO, S = os.environ['REPO'], os.environ['S']
rng = np.random.default_rng(7)
sess = make_session(REPO + '/public/assets/scan/detector.onnx', threads=4)
SW, SH = 630, 880  # sticker px (63 x 88 mm)
stickers = []
for f in sorted(glob.glob(REPO + '/runtime/scan-testset/photos/*.jpg')):
    img = cv2.cvtColor(cv2.imread(f), cv2.COLOR_BGR2RGB)
    dets = detect(sess, img, side=1280, conf=0.2)
    if not dets: print('no card in', os.path.basename(f)); continue
    h, w = img.shape[:2]
    q = dets[0]['corners'] * [w, h]
    c = q.mean(0); q = q[np.argsort(np.arctan2(q[:, 1] - c[1], q[:, 0] - c[0]))]
    e0 = np.hypot(*(q[0] - q[1])) + np.hypot(*(q[2] - q[3])); e1 = np.hypot(*(q[1] - q[2])) + np.hypot(*(q[3] - q[0]))
    if e0 > e1: q = np.roll(q, -1, axis=0)  # first edge = short side
    M = cv2.getPerspectiveTransform(q.astype(np.float32), np.float32([[0, 0], [SW, 0], [SW, SH], [0, SH]]))
    st = cv2.warpPerspective(img, M, (SW, SH), flags=cv2.INTER_CUBIC)
    stickers.append((os.path.basename(f), st, dets[0]['score'], float(min(e0, e1) / 2)))
print('stickers', len(stickers), 'ref scores', [round(s[2], 2) for s in stickers])
print('card short side px in source photos', [round(s[3]) for s in stickers])
# rounded-corner alpha (radius 3 mm of 63 mm)
alpha = np.zeros((SH, SW), np.uint8); r = int(SW * 3.0 / 63)
cv2.rectangle(alpha, (r, 0), (SW - r, SH), 255, -1); cv2.rectangle(alpha, (0, r), (SW, SH - r), 255, -1)
for cx, cy in ((r, r), (SW - r, r), (r, SH - r), (SW - r, SH - r)): cv2.circle(alpha, (cx, cy), r, 255, -1)

def background(W, H, kind):
    if kind == 'wood':
        base = np.array([92, 64, 44], np.float32)
        n = cv2.resize(rng.normal(0, 1, (H // 40 + 2, W // 6 + 2)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
        img = base + n[..., None] * np.array([18, 14, 10], np.float32)
    elif kind == 'light':
        n = cv2.resize(rng.normal(0, 1, (H // 90 + 2, W // 90 + 2)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
        img = np.array([226, 222, 214], np.float32) + n[..., None] * 9
    elif kind == 'mat':
        gx = np.linspace(0, 1, W, dtype=np.float32)[None, :, None]; gy = np.linspace(0, 1, H, dtype=np.float32)[:, None, None]
        img = np.array([30, 40, 90], np.float32) * (1 - gx) + np.array([20, 110, 90], np.float32) * gx + gy * 30
    else:  # clutter: dark cloth + random non-card shapes
        img = np.full((H, W, 3), (38, 38, 44), np.float32)
        for _ in range(26):
            x, y = int(rng.integers(0, W)), int(rng.integers(0, H)); a, b = int(rng.integers(20, 260)), int(rng.integers(8, 60))
            col = tuple(int(v) for v in rng.integers(30, 235, 3))
            cv2.rectangle(img, (x, y), (x + a, y + b), col, -1)
        for _ in range(10):
            cv2.circle(img, (int(rng.integers(0, W)), int(rng.integers(0, H))), int(rng.integers(10, 70)), tuple(int(v) for v in rng.integers(30, 235, 3)), -1)
    img += rng.normal(0, 2.5, img.shape).astype(np.float32)
    return np.clip(img, 0, 255).astype(np.uint8)

def place(frame, st, centre, long_px, ang, tilt):
    """Paste sticker with its long side = long_px, rotated by ang (rad) and mild perspective tilt. Returns GT quad px."""
    h = long_px; w = long_px * 63 / 88
    base = np.array([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]])
    base = base * (1 + rng.uniform(-tilt, tilt, (4, 1)))  # perspective-like corner jitter
    R = np.array([[np.cos(ang), -np.sin(ang)], [np.sin(ang), np.cos(ang)]])
    q = base @ R.T + centre
    M = cv2.getPerspectiveTransform(np.float32([[0, 0], [SW, 0], [SW, SH], [0, SH]]), q.astype(np.float32))
    H, W = frame.shape[:2]
    warped = cv2.warpPerspective(st, M, (W, H), flags=cv2.INTER_AREA if long_px < SH else cv2.INTER_LINEAR)
    a = cv2.warpPerspective(alpha, M, (W, H), flags=cv2.INTER_AREA)[..., None].astype(np.float32) / 255
    # soft shadow
    sh = cv2.GaussianBlur(cv2.warpPerspective(alpha, M @ np.array([[1, 0, -6], [0, 1, -8], [0, 0, 1.0]]), (W, H)), (0, 0), 7)[..., None].astype(np.float32) / 255
    f = frame.astype(np.float32) * (1 - 0.35 * sh)
    frame[:] = np.clip(f * (1 - a) + warped.astype(np.float32) * a, 0, 255).astype(np.uint8)
    return q

def scene(W, H, n, rel_long, kind, max_ang_deg=18):
    frame = background(W, H, kind)
    long_px = rel_long * max(W, H); rad = 0.5 * np.hypot(long_px, long_px * 63 / 88)
    centres, gts, tries = [], [], 0
    while len(centres) < n and tries < 4000:
        tries += 1
        c = np.array([rng.uniform(rad * 0.9, W - rad * 0.9), rng.uniform(rad * 0.9, H - rad * 0.9)])
        if all(np.hypot(*(c - o)) > 2.02 * rad * 0.82 for o in centres): centres.append(c)
    for c in centres:
        ang = np.deg2rad(rng.uniform(-max_ang_deg, max_ang_deg)) + (np.pi / 2 if rng.random() < 0.2 else 0) + (np.pi if rng.random() < 0.15 else 0)
        st = stickers[int(rng.integers(len(stickers)))][1]
        gts.append(place(frame, st, c, long_px, ang, tilt=0.03).tolist())
    frame = cv2.GaussianBlur(frame, (0, 0), 0.9)  # video softness at 1080p
    frame = np.clip(frame.astype(np.float32) + rng.normal(0, 2.0, frame.shape), 0, 255).astype(np.uint8)
    return frame, gts

os.makedirs(S + '/scenes', exist_ok=True)
meta = []
# rel_long = card long side / frame long side. (n cards requested per scene)
plan = [(0.42, 1), (0.42, 2), (0.30, 3), (0.30, 4), (0.22, 6), (0.22, 8), (0.16, 10), (0.16, 14), (0.12, 18), (0.12, 24), (0.09, 30)]
kinds = ['wood', 'light', 'mat', 'clutter']
i = 0
for orient, (W, H) in (('land', (1920, 1080)), ('port', (1080, 1920))):
    for rel, n in plan:
        for rep in range(3):
            kind = kinds[(i + rep) % 4]
            fr, gts = scene(W, H, n, rel, kind)
            name = f'{orient}_{int(rel*100):02d}_{n:02d}_{rep}_{kind}'
            np.save(f'{S}/scenes/{name}.npy', fr)
            meta.append(dict(name=name, W=W, H=H, rel=rel, kind=kind, gt=gts)); i += 1
json.dump(meta, open(S + '/scenes.json', 'w'))
print('scenes', len(meta), 'cards', sum(len(m['gt']) for m in meta))
for nm in ('land_22_08_0', 'port_12_24_1', 'land_42_01_0', 'land_09_30_2'):
    m = next(x for x in meta if x['name'].startswith(nm))
    cv2.imwrite(f"{S}/preview_{nm}.jpg", cv2.cvtColor(np.load(f"{S}/scenes/{m['name']}.npy"), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 80])
