"""Rank of the true card for each test photo: whole photo vs rectified card. Usage: query_eval.py <index.npz> <model> <manifest.json> <outdir>"""
import sys, json, numpy as np, cv2
from pathlib import Path
from PIL import Image
sys.path.insert(0, str(Path(__file__).parent))
from embed import Embedder
from rectify import find_card
index, model, manifest, outdir = sys.argv[1:5]
z = np.load(index); ids, V = z['ids'], z['vecs'].astype(np.float32)
emb = Embedder(model); Path(outdir).mkdir(parents=True, exist_ok=True)
def rank(img_bgr):
    v = emb([Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB))])[0]
    sims = V @ v; order = np.argsort(-sims)
    return order, sims
res = []
for item in json.load(open(manifest)):
    img = cv2.imread(item['file']); truth = item['truth']
    t = np.where(ids == truth)[0]; ti = t[0] if len(t) else -1
    row = {'label': item['label']}
    for name, im in (('whole', img), ('rect', None)):
        if name == 'rect':
            im, how = find_card(img); row['how'] = how
            cv2.imwrite(f"{outdir}/{item['label']}.jpg", im)
        order, sims = rank(im)
        r = int(np.where(order == ti)[0][0]) + 1 if ti >= 0 else -1
        row[name] = r; row[name + '_top'] = str(ids[order[0]]); row[name + '_sim'] = round(float(sims[order[0]]), 3); row[name + '_gap'] = round(float(sims[order[0]] - sims[order[1]]), 3)
    res.append(row)
    print(f"{item['label']:34} whole#{row['whole']:<6} rect#{row['rect']:<6} {row['how']:5} top={row['rect_top']} sim={row['rect_sim']} gap={row['rect_gap']}", flush=True)
for k in ('whole', 'rect'):
    rs = [r[k] for r in res]
    print(k, 'top1', sum(1 for r in rs if r == 1), 'top5', sum(1 for r in rs if 0 < r <= 5), 'top10', sum(1 for r in rs if 0 < r <= 10), 'of', len(rs))
