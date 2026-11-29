"""Fine-tunes the QuadDet card detector for a small model input (design/SKENER-AUDIT.md, N14).

The shipped detector was trained for a 1280 px input; in the browser it runs at 640 px, where it
misses small cards. This continues training from the published weights on synthetic tables
(synth_tables.py) rendered at the browser's size, so the same network learns cards of 50-270 px.

  python train_detector.py <weights folder> <out dir> [--steps 3000] [--batch 16] [--lr 2e-4] [--workers 6]

  <weights folder>  a snapshot of the CardCorpus repo: models/detector.safetensors
  <out dir>         detector.safetensors (the fine-tuned weights), detector.onnx (same interface as
                    public/assets/scan/detector.onnx), train.log

Conventions of the published model, measured with it (not documented upstream):
  - centre = mean of the four corners; size = sqrt(area of the quad), predicted as log(size / 4)
  - corners in image order, clockwise, starting at the corner with the smallest x + y;
    each as an offset from the centre in units of size
  - a second head marks every corner (peak score + sub-cell offset); decode snaps corners to it
Needs torch, timm, safetensors, numpy, opencv (see README: a separate virtualenv).
"""
import argparse, glob, math, os, sys, time
import numpy as np, cv2, torch, torch.nn.functional as F
from safetensors.torch import load_file, save_file

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cc_models import QuadDet
from synth_tables import scene, FRONTS

STRIDE, SIDE = 4, 640


def raw(model, x):
    """The network up to the three heads, without the peak picking of forward()."""
    feats = model.backbone(x)
    p = model.context(model.lateral[-1](feats[-1]))
    for i in range(len(feats) - 2, -1, -1):
        p = model.smooth[i](model.lateral[i](feats[i]) + F.interpolate(p, scale_factor=2.0, mode="nearest"))
    y = model.head(p)
    return model.heat(y), model.reg(y), model.corner(y)


def order(quad):
    """Corners clockwise in the image, starting at the one with the smallest x + y."""
    c = quad.mean(0)
    q = quad[np.argsort(np.arctan2(quad[:, 1] - c[1], quad[:, 0] - c[0]))]
    return np.roll(q, -int(np.argmin(q.sum(1))), axis=0)


def splat(heat, x, y, sigma):
    """A Gaussian peak of 1 at cell (x, y), kept as the maximum with what is already there."""
    h, w = heat.shape
    r = int(3 * sigma) + 1
    x0, x1, y0, y1 = max(0, x - r), min(w, x + r + 1), max(0, y - r), min(h, y + r + 1)
    if x0 >= x1 or y0 >= y1: return
    yy, xx = np.mgrid[y0:y1, x0:x1]
    np.maximum(heat[y0:y1, x0:x1], np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sigma * sigma)), out=heat[y0:y1, x0:x1])


class Tables(torch.utils.data.IterableDataset):
    """Endless synthetic tables at the browser's input size, letterboxed like scan-detect.js."""

    def __init__(self, files, seed, real=None, share=0.0):
        self.files, self.seed, self.real, self.share = files, seed, real or [], share

    def photo(self, rng):
        """A random piece of a real, pseudo-labelled photo (pseudo_label.py) at the browser's size:
        real tables, hands and light, which the synthetic scenes lack."""
        path, lab = self.real[rng.integers(len(self.real))]
        img = cv2.imread(path)
        H0, W0 = img.shape[:2]
        k = rng.uniform(0.55, 1.0)
        w, h = int(W0 * k), int(H0 * k)
        x0, y0 = int(rng.integers(0, W0 - w + 1)), int(rng.integers(0, H0 - h + 1))
        g = 640 / max(w, h) * rng.uniform(0.75, 1.0)
        W, H = max(32, round(w * g)), max(32, round(h * g))
        img = cv2.resize(img[y0:y0 + h, x0:x0 + w], (W, H), interpolation=cv2.INTER_AREA)
        quads = [(np.array(c['quad'], np.float32) - [x0, y0]) * g for c in lab['cards']]
        if rng.random() < 0.5:
            img = img[:, ::-1]; quads = [np.stack([W - q[:, 0], q[:, 1]], 1) for q in quads]
        img = np.clip(img.astype(np.float32) * rng.uniform(0.75, 1.2) + rng.uniform(-18, 18), 0, 255).astype(np.uint8)
        if rng.random() < 0.3: img = cv2.GaussianBlur(img, (0, 0), rng.uniform(0.4, 1.2))
        return np.ascontiguousarray(img), {'cards': [{'quad': q} for q in quads if 0 <= q[:, 0].mean() < W and 0 <= q[:, 1].mean() < H]}, W, H

    def __iter__(self):
        info = torch.utils.data.get_worker_info()
        rng = np.random.default_rng(self.seed + (info.id if info else 0) * 7919)
        cv2.setNumThreads(1)
        while True:
            if self.real and rng.random() < self.share:
                img, lab, W, H = self.photo(rng)
            else:
                W, H = (640, 360) if rng.random() < 0.5 else (360, 640)
                img, lab = scene(rng, self.files, W, H)
            canvas = np.full((SIDE, SIDE, 3), 114, np.uint8)
            canvas[:H, :W] = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
            g = SIDE // STRIDE
            heat, cheat = np.zeros((g, g), np.float32), np.zeros((g, g), np.float32)
            reg, rmask = np.zeros((11, g, g), np.float32), np.zeros((g, g), np.float32)
            coff, cmask = np.zeros((2, g, g), np.float32), np.zeros((g, g), np.float32)
            for card in lab['cards']:
                q = order(np.array(card['quad'], np.float32))
                c = q.mean(0); d1, d2 = q[2] - q[0], q[3] - q[1]
                size = math.sqrt(max(1e-3, 0.5 * abs(d1[0] * d2[1] - d1[1] * d2[0])))
                x, y = int(c[0] / STRIDE), int(c[1] / STRIDE)
                if not (0 <= x < g and 0 <= y < g): continue
                splat(heat, x, y, max(0.8, size / STRIDE * 0.08))
                reg[0, y, x], reg[1, y, x], reg[2, y, x] = c[0] / STRIDE - (x + 0.5), c[1] / STRIDE - (y + 0.5), math.log(size / STRIDE)
                reg[3:, y, x] = ((q - c) / size).reshape(-1)
                rmask[y, x] = 1
                for px, py in q:
                    cx, cy = int(px / STRIDE), int(py / STRIDE)
                    if not (0 <= cx < g and 0 <= cy < g): continue
                    splat(cheat, cx, cy, 0.8)
                    coff[0, cy, cx], coff[1, cy, cx] = px / STRIDE - (cx + 0.5), py / STRIDE - (cy + 0.5)
                    cmask[cy, cx] = 1
            yield (torch.from_numpy(canvas.transpose(2, 0, 1).copy()), torch.from_numpy(heat), torch.from_numpy(reg), torch.from_numpy(rmask),
                   torch.from_numpy(cheat), torch.from_numpy(coff), torch.from_numpy(cmask))


def focal(logit, target):
    """Penalty-reduced focal loss of CenterNet, per positive."""
    p = torch.sigmoid(logit).clamp(1e-4, 1 - 1e-4)
    pos = target.eq(1).float()
    loss = -(pos * (1 - p) ** 2 * torch.log(p) + (1 - pos) * (1 - target) ** 4 * p ** 2 * torch.log(1 - p)).sum()
    return loss / pos.sum().clamp(min=1)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('weights'); ap.add_argument('out')
    ap.add_argument('--steps', type=int, default=3000); ap.add_argument('--batch', type=int, default=16)
    ap.add_argument('--lr', type=float, default=1e-4); ap.add_argument('--workers', type=int, default=6); ap.add_argument('--seed', type=int, default=1); ap.add_argument('--real', default='', help='folder of real photos with labels.json from pseudo_label.py'); ap.add_argument('--real-share', type=float, default=0.35); ap.add_argument('--skip', default='', help='comma-separated photo files kept out of training (validation)'); ap.add_argument('--backbone', type=float, default=0.2, help='learning rate of the backbone as a share of --lr')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    dev = 'mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu'
    model = QuadDet()
    model.load_state_dict(load_file(os.path.join(a.weights, 'models/detector.safetensors')))
    model.to(dev).eval()  # BatchNorm keeps the published statistics: small batches would only disturb them
    files = sorted(f for f in glob.glob(os.path.join(FRONTS, '*', '*.webp')) if '.thumb.' not in f)
    real = []
    if a.real:
        import json
        skip = set(a.skip.split(','))
        real = [(os.path.join(a.real, l['file']), l) for l in json.load(open(os.path.join(a.real, 'labels.json'))) if l['file'] not in skip and l['cards']]
        print(len(real), 'real photos,', sum(len(l['cards']) for _, l in real), 'labelled cards', flush=True)
    data = iter(torch.utils.data.DataLoader(Tables(files, a.seed, real, a.real_share), batch_size=a.batch, num_workers=a.workers, persistent_workers=True))
    # The backbone learned from real photos; it moves slowly so it keeps what it knows about them,
    # while the neck and the heads adapt to small cards.
    back = [p for n, p in model.named_parameters() if n.startswith('backbone.')]
    rest = [p for n, p in model.named_parameters() if not n.startswith('backbone.')]
    opt = torch.optim.AdamW([{'params': back, 'lr': a.lr * a.backbone}, {'params': rest, 'lr': a.lr}], weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[a.lr * a.backbone, a.lr], total_steps=a.steps, pct_start=0.05)
    log = open(os.path.join(a.out, 'train.log'), 'a'); t0 = time.time(); avg = None
    print(f'device {dev}, {len(files)} card fronts, {a.steps} steps of {a.batch}', flush=True)
    for step in range(1, a.steps + 1):
        img, heat, reg, rmask, cheat, coff, cmask = [t.to(dev) for t in next(data)]
        h, r, c = raw(model, img.float() / 255)
        n, nc = rmask.sum().clamp(min=1), cmask.sum().clamp(min=1)
        l_heat, l_cheat = focal(h[:, 0], heat), focal(c[:, 0], cheat)
        diff = (r - reg).abs() * rmask[:, None]
        l_off, l_size, l_quad = diff[:, :2].sum() / n, diff[:, 2].sum() / n, diff[:, 3:].sum() / n
        l_coff = ((c[:, 1:] - coff).abs() * cmask[:, None]).sum() / nc
        loss = l_heat + l_cheat + l_off + 0.5 * l_size + 4.0 * l_quad + l_coff
        opt.zero_grad(set_to_none=True); loss.backward(); torch.nn.utils.clip_grad_norm_(model.parameters(), 10.0); opt.step(); sched.step()
        parts = np.array([loss.item(), l_heat.item(), l_cheat.item(), l_off.item(), l_size.item(), l_quad.item(), l_coff.item()])
        avg = parts if avg is None else avg * 0.98 + parts * 0.02
        if step % 50 == 0 or step == 1:
            line = f'step {step:5d}  {time.time() - t0:6.0f} s  loss {avg[0]:.3f}  heat {avg[1]:.3f}  corner {avg[2]:.3f}  off {avg[3]:.3f}  size {avg[4]:.3f}  quad {avg[5]:.4f}  coff {avg[6]:.3f}'
            print(line, flush=True); log.write(line + '\n'); log.flush()
        if step % 500 == 0 or step == a.steps:
            save_file({k: v.detach().cpu().contiguous() for k, v in model.state_dict().items()}, os.path.join(a.out, 'detector.safetensors'))
    model.cpu().eval()
    path = os.path.join(a.out, 'detector.onnx')
    torch.onnx.export(model, (torch.rand(1, 3, 640, 384),), path, input_names=['image'], output_names=['out'],
                      dynamic_axes={'image': {2: 'h', 3: 'w'}, 'out': {2: 'h4', 3: 'w4'}}, opset_version=17, dynamo=False)
    print('wrote', path, f'{os.path.getsize(path) / 1e6:.1f} MB', flush=True)
    os._exit(0)  # the data workers never end by themselves
