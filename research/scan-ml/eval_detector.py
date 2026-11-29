"""How many cards a detector finds on the synthetic tables of synth_tables.py, by card size and input size.

  python eval_detector.py <dataset dir> [model.onnx] [--sides 640,960,1280] [--conf 0.28]

A card counts as found when a detection's centre is within 30 % of the card's short side and its
corners are on average within 15 % of it. Prints found / all (false detections) per size bucket.
"""
import argparse, collections, json, os, time
import numpy as np, cv2
from qd import make_session, detect, corner_err

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ap = argparse.ArgumentParser()
ap.add_argument('data'); ap.add_argument('model', nargs='?', default=os.path.join(ROOT, 'public/assets/scan/detector.onnx'))
ap.add_argument('--sides', default='640,960,1280'); ap.add_argument('--conf', type=float, default=0.28)
a = ap.parse_args()
sess = make_session(a.model, threads=4)
sides = [int(x) for x in a.sides.split(',')]
res = collections.defaultdict(lambda: dict(gt=0, hit=0, fp=0, err=[]))
times = collections.defaultdict(list)
for lab in json.load(open(os.path.join(a.data, 'labels.json'))):
    fr = cv2.cvtColor(cv2.imread(os.path.join(a.data, 'img', lab['file'])), cv2.COLOR_BGR2RGB); W, H = lab['W'], lab['H']
    for side in sides:
        t0 = time.perf_counter(); dets = detect(sess, fr, side=side, conf=a.conf); times[side].append(time.perf_counter() - t0)
        used = set()
        rel = lab['cards'][0]['rel'] if lab['cards'] else 0
        bucket = min([0.09, 0.12, 0.16, 0.22, 0.3, 0.42, 0.6, 0.75], key=lambda b: abs(b - rel))
        r = res[(bucket, side)]; r['gt'] += len(lab['cards'])
        for c in lab['cards']:
            g = np.array(c['quad']); gc = g.mean(0); short = min(np.hypot(*(g[0] - g[1])), np.hypot(*(g[1] - g[2])))
            best = None
            for di, d in enumerate(dets):
                if di in used or np.hypot(*(d['c'] * [W, H] - gc)) > 0.3 * short: continue
                e = corner_err(d['corners'] * [W, H], g)
                if best is None or e[0] < best[1]: best = (di, e[0])
            if best and best[1] < 0.15 * short:
                used.add(best[0]); r['hit'] += 1; r['err'].append(best[1] / short)
        r['fp'] += len(dets) - len(used)
print('card size | ' + ' | '.join(f'{s:>4} px input' for s in sides))
for b in sorted({k[0] for k in res}, reverse=True):
    print(f'{int(b * 100):>7} % | ' + ' | '.join(f"{res[(b, s)]['hit']:>3}/{res[(b, s)]['gt']:<3} ({res[(b, s)]['fp']:>2})" + ' ' * 2 for s in sides))
print('all       | ' + ' | '.join(f"{sum(res[(b, s)]['hit'] for b in {k[0] for k in res}):>3}/{sum(res[(b, s)]['gt'] for b in {k[0] for k in res}):<3} ({sum(res[(b, s)]['fp'] for b in {k[0] for k in res}):>2})  " for s in sides))
print('median ms | ' + ' | '.join(f'{np.median(times[s]) * 1000:>13.0f}' for s in sides))
