"""Pictures of the Japanese cards for the scanner index (cc_index_jp.py), from TCGdex's asset host.
Usage: jp_fronts.py <POKEMON-COLLECTOR root> <out folder> [workers]

Every card of data/jp-catalog.json.gz with an image: <image>/high.webp (600 x 825), resized to the matcher's
straightened size (384 x 536, bicubic, as cc_index.py does) and kept as <out>/<set>/<card id>.webp. Already
downloaded cards are skipped, so a rerun only fetches new ones. A few requests at a time (default 6).
The pictures stay in runtime/ (not in releases); the app itself shows TCGdex's own URLs.
"""
import gzip, io, json, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

W, H = 384, 536
root, out = Path(sys.argv[1]), Path(sys.argv[2])
workers = int(sys.argv[3]) if len(sys.argv) > 3 else 6
data = json.load(gzip.open(root / "data/jp-catalog.json.gz"))
cards = [c for c in data["cards"] if c[4]]
# Pictures of cards TCGdex lists no card for (imageOnly: set -> numbers), for jp_identify.py.
series = {s["id"]: s["series"] for s in data["sets"]}
cards += [[f"{s}-{n}", s, n, None, f"https://assets.tcgdex.net/ja/{series[s]}/{s}/{n}"]
          for s, nums in (data.get("imageOnly") or {}).items() for n in nums]


def fetch(card):
    cid, set_id, image = card[0], card[1], card[4]
    path = out / set_id / f"{cid}.webp"
    if path.exists():
        return "kept"
    for attempt in range(4):
        try:
            src = image if image.endswith(".jpg") else image + "/high.webp"  # pokemon-card.com: the full URL
            req = urllib.request.Request(src, headers={"User-Agent": "pokelandia-scan-index"})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
            img = Image.open(io.BytesIO(data)).convert("RGB").resize((W, H), Image.BICUBIC)
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            img.save(tmp, "WEBP", quality=92)
            tmp.rename(path)
            time.sleep(0.05)
            return "new"
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return "missing"
            time.sleep(2 ** attempt)
        except Exception:
            time.sleep(2 ** attempt)
    return "failed"


t0, tally = time.time(), {}
with ThreadPoolExecutor(workers) as pool:
    for i, r in enumerate(pool.map(fetch, cards)):
        tally[r] = tally.get(r, 0) + 1
        if i % 500 == 0:
            print(i, len(cards), tally, f"{time.time() - t0:.0f}s", flush=True)
print("done", len(cards), tally, f"{time.time() - t0:.0f}s")
