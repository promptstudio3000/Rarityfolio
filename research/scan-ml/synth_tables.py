"""Synthetic photos of cards on a table, with exact corner labels, from the catalogue's card fronts.

For training and measuring a card detector (design/SKENER-AUDIT.md, N14): labels are free, and the
hard cases the real detector meets can be dialled in: small cards far away, many cards, any rotation,
perspective, busy backgrounds, sleeves, glare, shadows, blur, video compression.

  python synth_tables.py <out dir> [--n 200] [--seed 1] [--size 1280x720]

Writes <out>/img/NNNNN.jpg and <out>/labels.json:
  [{"file", "W", "H", "bg", "cards": [{"id", "quad": [[x, y] x 4], "rel", "sleeve", "glare"}]}]
quad = the card's own top-left, top-right, bottom-right, bottom-left in pixels; rel = the card's
longer side as a share of the frame's longer side. Needs numpy and OpenCV only.
"""
import argparse, glob, json, os
import numpy as np, cv2

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FRONTS = os.path.join(ROOT, 'public', 'assets', 'card-fronts')
SIZES = [0.09, 0.12, 0.16, 0.22, 0.3, 0.42, 0.6, 0.8]  # the card's longer side as a share of the frame's
SIZE_P = [0.1, 0.15, 0.17, 0.16, 0.12, 0.1, 0.1, 0.1]


def background(rng, W, H):
    kind = rng.choice(['plain', 'wood', 'mat', 'cloth', 'clutter'], p=[0.2, 0.25, 0.2, 0.15, 0.2])
    base = rng.integers(25, 215, 3).astype(np.float32)
    img = np.ones((H, W, 3), np.float32) * base
    if kind == 'wood':
        base = np.array([rng.integers(90, 190), rng.integers(60, 140), rng.integers(30, 100)], np.float32)
        y = np.arange(H, dtype=np.float32)[:, None]
        grain = sum(np.sin(y / rng.uniform(3, 40) + rng.uniform(0, 6) + np.cumsum(rng.normal(0, 0.02, W))[None, :] * rng.uniform(2, 30)) * rng.uniform(3, 14) for _ in range(4))
        img = base + grain[..., None]
        if rng.random() < 0.5: img = np.ascontiguousarray(img.transpose(1, 0, 2)[:H, :W] if W == H else cv2.resize(cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE), (W, H)))
    elif kind == 'mat':
        noise = cv2.resize(rng.normal(0, 1, (H // 24 + 2, W // 24 + 2)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
        img = img + noise[..., None] * rng.uniform(8, 30)
        for _ in range(rng.integers(0, 4)):  # printed zones of a playmat
            x, y, w, h = rng.integers(0, W), rng.integers(0, H), rng.integers(W // 8, W // 2), rng.integers(H // 8, H // 2)
            cv2.rectangle(img, (int(x), int(y)), (int(x + w), int(y + h)), [float(v) for v in rng.integers(20, 235, 3)], int(rng.integers(2, 6)))
    elif kind == 'cloth':
        img = img + rng.normal(0, rng.uniform(4, 14), (H, W, 1)).astype(np.float32)
    elif kind == 'clutter':
        for _ in range(rng.integers(6, 22)):  # other things on the table: boxes, paper, coins
            c = [float(v) for v in rng.integers(10, 245, 3)]
            if rng.random() < 0.6:
                box = cv2.boxPoints(((float(rng.integers(0, W)), float(rng.integers(0, H))), (float(rng.integers(30, W // 3)), float(rng.integers(30, H // 3))), float(rng.uniform(0, 180))))
                cv2.fillPoly(img, [box.astype(np.int32)], c)
            else:
                cv2.circle(img, (int(rng.integers(0, W)), int(rng.integers(0, H))), int(rng.integers(10, H // 6)), c, -1)
    # uneven light across the table
    gx = np.linspace(rng.uniform(0.6, 1.0), rng.uniform(0.6, 1.2), W, dtype=np.float32)[None, :, None]
    gy = np.linspace(rng.uniform(0.7, 1.0), rng.uniform(0.7, 1.15), H, dtype=np.float32)[:, None, None]
    return np.clip(img * gx * gy, 0, 255), str(kind)


def dress(rng, card):
    """Sleeve, glare and exposure on the flat card (BGR float). Returns (card, sleeve, glare)."""
    h, w = card.shape[:2]
    sleeve = rng.random() < 0.3
    if sleeve:  # a slightly larger glossy sleeve: a light rim and a film over the picture
        pad = int(w * rng.uniform(0.02, 0.05)); tint = rng.uniform(200, 255)
        card = cv2.copyMakeBorder(card, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=[tint] * 3)
        card = card * 0.9 + 25
    glare = rng.random() < 0.35
    if glare:
        h2, w2 = card.shape[:2]
        mask = np.zeros((h2, w2), np.float32)
        cv2.ellipse(mask, (int(rng.uniform(0, w2)), int(rng.uniform(0, h2))), (int(w2 * rng.uniform(0.15, 0.6)), int(h2 * rng.uniform(0.05, 0.3))), float(rng.uniform(0, 180)), 0, 360, 1.0, -1)
        mask = cv2.GaussianBlur(mask, (0, 0), w2 * 0.06) * rng.uniform(0.35, 0.95)
        card = card * (1 - mask[..., None]) + 255 * mask[..., None]
    return np.clip(card * rng.uniform(0.7, 1.15) + rng.uniform(-15, 15), 0, 255), sleeve, glare


def scene(rng, files, W, H):
    img, bg = background(rng, W, H)
    long_side = max(W, H)
    # From a whole table seen from far away to one card filling the picture (a detector trained
    # without large cards forgets them: measured, 8 of 25 real close-ups found).
    rel = float(rng.choice(SIZES, p=SIZE_P)) * rng.uniform(0.9, 1.1)
    ch = min(rel * long_side, 0.95 * H, 0.95 * W * 88 / 63); cw = ch * 63 / 88
    rel = ch / long_side
    want = int(np.clip(rng.integers(1, max(2, 1 + int(0.55 * W * H / (cw * ch)))), 1, 40))
    placed, cards = [], []
    for _ in range(want * 6):
        if len(cards) >= want: break
        f = files[rng.integers(len(files))]
        src = cv2.imread(f, cv2.IMREAD_COLOR)
        if src is None: continue
        flat, sleeve, glare = dress(rng, src.astype(np.float32))
        fh, fw = flat.shape[:2]
        ang = np.deg2rad(rng.normal(0, 8) if rng.random() < 0.6 else rng.uniform(0, 360))
        cx = rng.uniform(min(cw * 0.4, W / 2), max(W - cw * 0.4, W / 2)); cy = rng.uniform(min(ch * 0.4, H / 2), max(H - ch * 0.4, H / 2))
        if rel > 0.45: ang = np.deg2rad(rng.normal(0, 6) + (180 if rng.random() < 0.15 else 0))  # a close-up is held roughly upright
        r = np.hypot(cw, ch) / 2
        if any(np.hypot(cx - px, cy - py) < (r + pr) * (0.62 if rng.random() < 0.85 else 0.45) for px, py, pr in placed): continue
        k = (cw / 63 * (fw / (src.shape[1]))) if False else cw / src.shape[1]  # sleeve makes the object larger, the card itself keeps its size
        off = (fw - src.shape[1]) / 2  # sleeve padding in source pixels
        local = np.array([[-off, -off], [fw - off, -off], [fw - off, fh - off], [-off, fh - off]], np.float32) * k - [cw / 2, ch / 2]
        inner = np.array([[0, 0], [src.shape[1], 0], [src.shape[1], src.shape[0]], [0, src.shape[0]]], np.float32) * k - [cw / 2, ch / 2]
        R = np.array([[np.cos(ang), -np.sin(ang)], [np.sin(ang), np.cos(ang)]], np.float32)
        persp = 1 + rng.normal(0, 0.035, (4, 1)).astype(np.float32)  # the phone is never exactly above the card
        dst_outer = (local * persp) @ R.T + [cx, cy]
        Hm = cv2.getPerspectiveTransform(np.array([[0, 0], [fw, 0], [fw, fh], [0, fh]], np.float32), dst_outer.astype(np.float32))
        quad = cv2.perspectiveTransform((np.array([[off, off], [fw - off, off], [fw - off, fh - off], [off, fh - off]], np.float32))[None], Hm)[0]
        warped = cv2.warpPerspective(flat, Hm, (W, H), flags=cv2.INTER_AREA if k < 1 else cv2.INTER_LINEAR)
        mask = cv2.warpPerspective(np.ones((fh, fw), np.float32), Hm, (W, H), flags=cv2.INTER_LINEAR)
        shadow = cv2.GaussianBlur(np.roll(mask, (int(rng.integers(2, 10)), int(rng.integers(2, 10))), (0, 1)), (0, 0), max(2.0, cw * 0.03)) * rng.uniform(0.15, 0.5)
        img = img * (1 - shadow[..., None] * (1 - mask[..., None]))
        img = img * (1 - mask[..., None]) + warped * mask[..., None]
        placed.append((cx, cy, r))
        cards.append({'id': os.path.basename(f).rsplit('-', 1)[0], 'quad': np.round(quad, 1).tolist(), 'rel': round(rel, 3), 'sleeve': bool(sleeve), 'glare': bool(glare)})
    # the camera: motion blur, sensor noise, compression
    if rng.random() < 0.35:
        n = int(rng.integers(3, max(4, int(cw * 0.06) + 4))); kern = np.zeros((n, n), np.float32); kern[n // 2, :] = 1 / n
        kern = cv2.warpAffine(kern, cv2.getRotationMatrix2D((n / 2 - 0.5, n / 2 - 0.5), float(rng.uniform(0, 180)), 1), (n, n)); kern /= max(kern.sum(), 1e-6)
        img = cv2.filter2D(img, -1, kern)
    img = np.clip(img + rng.normal(0, rng.uniform(0, 6), img.shape), 0, 255).astype(np.uint8)
    return img, {'W': W, 'H': H, 'bg': bg, 'cards': cards}


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('out'); ap.add_argument('--n', type=int, default=200); ap.add_argument('--seed', type=int, default=1); ap.add_argument('--size', default='')
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    files = sorted(f for f in glob.glob(os.path.join(FRONTS, '*', '*.webp')) if '.thumb.' not in f)
    os.makedirs(os.path.join(a.out, 'img'), exist_ok=True)
    labels = []
    for i in range(a.n):
        W, H = (map(int, a.size.split('x')) if a.size else ((1280, 720) if rng.random() < 0.5 else (720, 1280)))
        img, lab = scene(rng, files, W, H)
        name = f'{i:05d}.jpg'
        cv2.imwrite(os.path.join(a.out, 'img', name), img, [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(55, 92))])
        labels.append({'file': name, **lab})
    json.dump(labels, open(os.path.join(a.out, 'labels.json'), 'w'))
    print(a.n, 'scenes,', sum(len(l['cards']) for l in labels), 'cards ->', a.out)
