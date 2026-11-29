"""Labels real photos of cards with the shipped detector at large inputs, for fine-tuning at 640 px.

Real photos have no corner labels. The shipped model is good when it sees the picture large
(1280-1920 px), so its detections there serve as labels for training the same network to do as well
at the browser's 640 px: real tables, hands and light instead of synthetic backgrounds only.

  python pseudo_label.py <folder with images> [--conf 0.35]

Writes <folder>/labels.json in the format of synth_tables.py (quad = clockwise corners, pixels).
Cards the model misses stay unlabelled, so check the count per photo before trusting a set.
"""
import argparse, glob, json, os
import numpy as np, cv2
from qd import make_session, detect

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ap = argparse.ArgumentParser(); ap.add_argument('folder'); ap.add_argument('--conf', type=float, default=0.35)
a = ap.parse_args()
sess = make_session(os.path.join(ROOT, 'public/assets/scan/detector.onnx'), threads=4)
labels = []
for f in sorted(glob.glob(os.path.join(a.folder, '*'))):
    img = cv2.imread(f)
    if img is None: continue
    H, W = img.shape[:2]; rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    found = []
    for side in (1920, 1280, 960):  # larger looks first: small cards need them, large cards the smaller ones
        for d in detect(sess, rgb, side=side, conf=a.conf):
            q = d['corners'] * [W, H]; c = q.mean(0)
            short = min(np.hypot(*(q[0] - q[1])), np.hypot(*(q[1] - q[2]))); long_ = max(np.hypot(*(q[0] - q[1])), np.hypot(*(q[1] - q[2])))
            if short < 12 or not 0.5 < short / long_ < 0.92: continue  # a card is 63 x 88 (0.72), seen at an angle
            if any(np.hypot(*(c - o['c'])) < 0.4 * min(short, o['short']) for o in found): continue
            found.append({'c': c, 'short': short, 'quad': q, 'score': d['score']})
    labels.append({'file': os.path.basename(f), 'W': W, 'H': H, 'bg': 'real',
                   'cards': [{'id': '', 'quad': np.round(o['quad'], 1).tolist(), 'rel': round(float(max(np.hypot(*(o['quad'][0] - o['quad'][1])), np.hypot(*(o['quad'][1] - o['quad'][2]))) / max(W, H)), 3), 'score': round(o['score'], 2)} for o in found]})
    print(f"{os.path.basename(f):12} {W}x{H}  {len(found):3} cards  median size {np.median([c['rel'] for c in labels[-1]['cards']]) if found else 0:.2f}")
json.dump(labels, open(os.path.join(a.folder, 'labels.json'), 'w'))
print(len(labels), 'photos,', sum(len(l['cards']) for l in labels), 'cards')
