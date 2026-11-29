"""CardCorpus's own English index (card pictures, copy pictures and extra photos, "views") mapped to our card ids.
Usage: cc_map.py <weights folder> <POKEMON-COLLECTOR root> <out.npz>

A CardCorpus print maps to our card by our card-images reference (cards we took from CardCorpus), else by
set name + collector number (+ the same name). A view stands for the first mapped card of its picture group.
"""
import gzip, json, re, sys, unicodedata
from collections import Counter
from pathlib import Path

import numpy as np

folder, root, out = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]

def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s.replace("&", "and"))

def num(s):
    s = (s or "").split("/")[0].strip().upper()
    return s.lstrip("0") or "0"

cat = json.load(gzip.open(root / "data/catalog.json.gz"))
imgs = {c["id"]: c for c in json.load(gzip.open(root / "data/card-images.json.gz"))["cards"]}
set_by_name = {}
for s in cat["sets"]:
    set_by_name.setdefault(norm(s["name"]), []).append(s["id"])
released = {s["id"]: s.get("released") for s in cat["sets"]}
ours, by_name_num = {}, {}
for c in cat["cards"]:
    ours.setdefault((c["set_id"], num(c["number"])), []).append(c)
    by_name_num.setdefault((norm(c["name"]), num(c["number"])), []).append(c)
direct = {}
for cid, c in imgs.items():
    m = re.match(r"https://pokemon\.cardcorpus\.com/v1/sets/(english/[^.#]+)\.json#(.+)$", c.get("reference") or "")
    if m:
        direct[(m.group(1), m.group(2))] = cid

rows = [json.loads(l) for l in gzip.open(folder / "index/cards.jsonl.gz", "rt")]
handles = json.load(open(folder / "index/rows.json"))
groups = json.load(open(folder / "index/dupe-groups.json"))
mapped, why = {}, Counter()
for r in rows:
    if r["kind"] == "view" or r.get("catalog") != "english":
        continue
    cid = direct.get((r["set"], r["card"]))
    if cid:
        why["direct"] += 1
    else:
        hits = [c for sid in set_by_name.get(norm(r.get("set_name")), []) for c in ours.get((sid, num(r.get("number") or r["card"])), [])]
        hits = [c for c in hits if norm(c["name"]) == norm(r.get("name"))] or hits
        if len(hits) != 1:  # set names differ (151, Galarian Gallery as its own set...): name + number + release date
            same = by_name_num.get((norm(r.get("name")), num(r.get("number") or r["card"])), [])
            hits = [c for c in same if released.get(c["set_id"]) == r.get("release_date")] or (same if len(same) == 1 else [])
        if len(hits) == 1:
            cid = hits[0]["id"]; why["set+number"] += 1
        else:
            why["ambiguous" if hits else "unmapped"] += 1
    if cid and cid in imgs:
        mapped[r["handle"]] = cid
first_in_group = {}
for h in handles:  # index order: a view stands for the first mapped card of its group
    if h in mapped and groups.get(h) and groups[h] not in first_in_group:
        first_in_group[groups[h]] = mapped[h]
for r in rows:
    if r["kind"] == "view" and groups.get(r["handle"]) in first_in_group:
        mapped[r["handle"]] = first_in_group[groups[r["handle"]]]; why["view"] += 1
keep = [i for i, h in enumerate(handles) if h in mapped]
E = np.load(folder / "index/embeddings.npy", mmap_mode="r")
ids = np.array([mapped[handles[i]] for i in keep])
kinds = np.array([("view" if handles[i].startswith("view-") else "card") for i in keep])
np.savez_compressed(out, ids=ids, vecs=np.asarray(E[keep]).astype(np.float16), kinds=kinds)
print(dict(why), "rows", len(keep), "cards covered", len(set(ids)), "of ours", len(imgs))
