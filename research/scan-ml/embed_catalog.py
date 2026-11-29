"""Embeds every catalogue card image. Usage: embed_catalog.py <db> <public_dir> <model> <out.npz>"""
import sys, sqlite3, time, numpy as np
from pathlib import Path
from PIL import Image
sys.path.insert(0, str(Path(__file__).parent))
from embed import Embedder
db, public, model, out = sys.argv[1:5]
rows = sqlite3.connect(f'file:{db}?mode=ro', uri=True).execute(
    "SELECT id, image FROM illustrated_cards WHERE image LIKE '/assets/card-fronts/%' ORDER BY id").fetchall()
emb = Embedder(model); ids, vecs, t0 = [], [], time.time()
for i in range(0, len(rows), 32):
    batch = rows[i:i + 32]; imgs, keep = [], []
    for cid, path in batch:
        f = Path(public) / path.lstrip('/')
        try: imgs.append(Image.open(f)); keep.append(cid)
        except Exception as e: print('skip', cid, e)
    if imgs: vecs.append(emb(imgs).astype(np.float16)); ids += keep
    if i % 1600 == 0: print(i, len(rows), f'{time.time() - t0:.0f}s', flush=True)
np.savez_compressed(out, ids=np.array(ids), vecs=np.concatenate(vecs))
print('done', len(ids), f'{time.time() - t0:.0f}s')
