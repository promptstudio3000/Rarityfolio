"""Recall / false positives / corner error vs detector input size on the synthetic table scenes (exact GT)."""
import os, sys, json, collections
import numpy as np, cv2
sys.path.insert(0, os.environ['S'])
from qd import make_session, detect, corner_err
REPO, S = os.environ['REPO'], os.environ['S']
model = sys.argv[1] if len(sys.argv) > 1 else REPO + '/public/assets/scan/detector.onnx'
interp = {'area': cv2.INTER_AREA, 'linear': cv2.INTER_LINEAR}[sys.argv[2] if len(sys.argv) > 2 else 'area']
sides = [int(x) for x in (sys.argv[3].split(',') if len(sys.argv) > 3 else '960,640,512,448,384,320'.split(','))]
conf = float(sys.argv[4]) if len(sys.argv) > 4 else 0.28
sess = make_session(model, threads=4)
meta = json.load(open(S + '/scenes.json'))
res = collections.defaultdict(lambda: dict(gt=0, hit=0, fp=0, err=[], errpx=[], score=[]))
per_det = {}
for m in meta:
    fr = np.load(f"{S}/scenes/{m['name']}.npy"); W, H = m['W'], m['H']
    for side in sides:
        dets = detect(sess, fr, side=side, conf=conf, interp=interp)
        used = set(); key = (side, m['rel'])
        r = res[key]; r['gt'] += len(m['gt'])
        for gi, g in enumerate(m['gt']):
            g = np.array(g); gc = g.mean(0); short = min(np.hypot(*(g[0] - g[1])), np.hypot(*(g[1] - g[2])))
            best = None
            for di, d in enumerate(dets):
                if di in used: continue
                dc = d['c'] * [W, H]
                if np.hypot(*(dc - gc)) < 0.3 * short:
                    e = corner_err(d['corners'] * [W, H], g)
                    if best is None or e[0] < best[1][0]: best = (di, e, d['score'])
            if best and best[1][0] < 0.15 * short:
                used.add(best[0]); r['hit'] += 1; r['err'].append(100 * best[1][0] / short); r['errpx'].append(best[1][0]); r['score'].append(best[2])
                per_det[(m['name'], gi, side)] = best[1][0] / short
        r['fp'] += len(dets) - len(used)
print(f"model={os.path.basename(model)} interp={sys.argv[2] if len(sys.argv)>2 else 'area'} conf={conf}")
print("rel = card long side / frame long side; card_px = card long side in detector input px; err = mean corner error in % of card SHORT side (median / p90); px1080 = median error in px of the 1920x1080 frame")
rels = sorted({k[1] for k in res}, reverse=True)
print("%-6s" % "side" + "".join(f"| rel {r:.2f}                          " for r in rels))
for side in sides:
    row = "%-6d" % side
    for rel in rels:
        r = res[(side, rel)]
        if not r['err']: row += f"| px{rel*side:4.0f} rec {r['hit']}/{r['gt']} (none)             "; continue
        row += f"| px{rel*side:4.0f} rec {100*r['hit']/r['gt']:5.1f}% fp{r['fp']:2d} err {np.median(r['err']):4.2f}/{np.percentile(r['err'],90):4.2f}% "
    print(row)
print("\ncompact: side -> overall recall, FP, median/p90 corner err % of card short side, median score")
for side in sides:
    gt = sum(res[(side, r)]['gt'] for r in rels); hit = sum(res[(side, r)]['hit'] for r in rels); fp = sum(res[(side, r)]['fp'] for r in rels)
    err = np.concatenate([res[(side, r)]['err'] for r in rels]) if hit else np.array([0]); sc = np.concatenate([res[(side, r)]['score'] for r in rels]) if hit else np.array([0])
    print(f"  {side}: recall {100*hit/gt:5.1f}% ({hit}/{gt}) fp {fp}  err {np.median(err):.2f}/{np.percentile(err,90):.2f}%  score med {np.median(sc):.2f}")
json.dump({f"{k[0]}|{k[1]}": dict(gt=v['gt'], hit=v['hit'], fp=v['fp'], med=float(np.median(v['err'])) if v['err'] else None, p90=float(np.percentile(v['err'], 90)) if v['err'] else None, medpx=float(np.median(v['errpx'])) if v['errpx'] else None) for k, v in res.items()}, open(S + f"/eval_{os.path.basename(model)}_{sys.argv[2] if len(sys.argv)>2 else 'area'}.json", 'w'))
