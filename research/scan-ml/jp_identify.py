"""Names for the Japanese cards TCGdex has pictures of but no card list (data/jp-catalog.json.gz imageOnly).
Usage: jp_identify.py <onnx dir> <weights folder> <index with ja- rows> <POKEMON-COLLECTOR root> <jp-fronts> <out.json>

Each picture (jp_fronts.py) is fingerprinted with the service's matcher and looked up in the index (English
cards and the named Japanese ones; never its own set). A card counts as identified only when the best match is
clear, measured against the next *different* name (gap). Japanese pictures resemble other Japanese cards
through their text, so the two languages are looked up apart:
  - a named Japanese card in another set, similarity >= 0.90 and gap >= 0.04 (a reprint): its Japanese name,
    Pokédex numbers and illustrator ("ja");
  - else an English card with similarity >= 0.85 and gap >= 0.05, or >= 0.70 and gap >= 0.03 inside the
    English set most of the set's sure matches point to (set logic): the Japanese species name when the
    English name is exactly the species (Pikachu -> ピカチュウ), else the English name, plus Pokédex numbers.
Anything else stays unnamed (only set and number are known). Writes {card id: {...}} and a per-set tally.
"""
import gzip, json, sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "deploy/scan-service"))
from cc_onnx import Matcher, W, H  # noqa: E402

onnx_dir, folder, index, root, fronts, out = sys.argv[1:7]
root = Path(root)
jp = json.load(gzip.open(root / "data/jp-catalog.json.gz"))
en = {c["id"]: c for c in json.load(gzip.open(root / "data/catalog.json.gz"))["cards"]}
traits = json.load(gzip.open(root / "data/card-traits.json.gz"))["cards"]
apos = lambda t: (t or "").replace("’", "'")
species = {apos(s["name"]): s for s in json.load(gzip.open(root / "data/species.json.gz"))["species"]}
named = {"ja-" + c[0]: {"name": c[3], "dex": c[6] or [], "illustrator": c[7]} for c in jp["cards"]}
z = np.load(index)
ids, V = z["ids"].astype(str), z["vecs"].astype(np.float32)
m = Matcher(Path(onnx_dir) / "matcher.onnx", Path(folder) / "models/heads.safetensors", 8)
todo = [(s, n) for s, nums in jp["imageOnly"].items() for n in nums]
# --validate=SV2a,S12a: also run named Japanese sets (their names hidden) to measure how often the name is right.
validate = [a.split("=", 1)[1].split(",") for a in sys.argv if a.startswith("--validate=")]
validate = validate[0] if validate else []
todo += [(c[1], c[2]) for c in jp["cards"] if c[1] in validate]
SUFFIX = __import__("re").compile(r"^(.+?)[ -](ex|EX|GX|V|VMAX|VSTAR|V-UNION|BREAK|LV\.X|Prime)$")


def japanese(name):
    """English card name -> Japanese when it is a species (plus ex/V/VMAX…), else None."""
    name = apos(name)
    sp = species.get(name)
    if sp and sp.get("names", {}).get("ja"):
        return sp["names"]["ja"]
    m = SUFFIX.match(name or "")
    if m:
        base, mega = m.group(1), ""
        if base.startswith("M "):  # XY-era Mega: "M Venusaur EX" -> MフシギバナEX
            base, mega = base[2:], "M"
        elif base.startswith("Mega "):  # Mega era: "Mega Venusaur ex" -> メガフシギバナex
            base, mega = base[5:], "メガ"
        ja = (species.get(base) or {}).get("names", {}).get("ja")
        if ja:
            return mega + ja + m.group(2)
    return None


def label(cid):
    if cid.startswith("ja-"):
        return named.get(cid, {}).get("name")
    return en.get(cid, {}).get("name")


is_ja = np.char.startswith(ids, "ja-")


def nearest(sims, mask):
    """(best id, similarity, gap to the next different name) among the rows in mask."""
    sims = np.where(mask, sims, -2)
    order = np.argsort(-sims)[:40]
    best = ids[order[0]]; name = label(best)
    other = next((float(sims[j]) for j in order[1:] if label(ids[j]) != name), 0.0)
    return best, float(sims[order[0]]), float(sims[order[0]]) - other


found = {}
for i in range(0, len(todo), 32):
    batch = [(s, n) for s, n in todo[i:i + 32] if (Path(fronts) / s / f"{s}-{n}.webp").is_file()]
    f = m.embed([Image.open(Path(fronts) / s / f"{s}-{n}.webp").convert("RGB").resize((W, H), Image.BICUBIC) for s, n in batch])
    for (s, n), v in zip(batch, f):
        sims = V @ v
        own = np.char.startswith(ids, f"ja-{s}-")
        found[(s, n)] = (nearest(sims, is_ja & ~own), nearest(sims, ~is_ja))
    print(i, len(todo), flush=True)

# Set-level logic: a Japanese set mostly maps onto one English set (S1H -> swsh1, S10b -> Pokémon GO,
# CP6 -> Evolutions): the English set most best matches of the set fall in, if it holds a third of them.
EN_SURE, EN_GAP, SET_SIM, SET_GAP, JA_SURE, JA_GAP = 0.85, 0.05, 0.45, 0.03, 0.90, 0.04
counterpart = {}
for s in set(t for t, _ in todo):
    best = [en_m[0].rsplit("-", 1)[0] for (t, n), (_, en_m) in found.items() if t == s]
    top = max(set(best), key=best.count)
    if best.count(top) >= 5 and best.count(top) * 3 >= len(best):
        counterpart[s] = top

result, tally = {}, {}
for (s, n), ((ja_id, ja_sim, ja_gap), (en_id, en_sim, en_gap)) in found.items():
    entry = {"ja": [ja_id, round(ja_sim, 4), round(ja_gap, 4)], "en": [en_id, round(en_sim, 4), round(en_gap, 4)]}
    if label(ja_id) and ja_sim >= JA_SURE and ja_gap >= JA_GAP:
        entry.update(name=label(ja_id), source="ja", match=ja_id, dex=named[ja_id]["dex"], illustrator=named[ja_id]["illustrator"])
    elif label(en_id) and ((en_sim >= EN_SURE and en_gap >= EN_GAP) or
                           (counterpart.get(s) == en_id.rsplit("-", 1)[0] and en_sim >= SET_SIM and en_gap >= SET_GAP)):
        name = label(en_id)
        ja_name = japanese(name)
        sure = en_sim >= EN_SURE and en_gap >= EN_GAP
        entry.update(name=ja_name or name, source="species" if ja_name else "en", en=name, match=en_id,
                     dex=(traits.get(en_id) or {}).get("dex") or [],
                     # the exact print (and so its illustrator) only from a sure picture match
                     illustrator=(traits.get(en_id) or {}).get("illustrator") if sure else None,
                     why="picture" if sure else "set " + counterpart[s])
    result[f"{s}-{n}"] = entry
    t = tally.setdefault(s, {"identified": 0, "unsure": 0, "none": 0})
    t["identified" if "name" in entry else "unsure" if max(en_sim, ja_sim) >= 0.70 else "none"] += 1
if validate:
    truth = {c[0]: c[3] for c in jp["cards"]}
    for s in validate:
        rows = [(k, v) for k, v in result.items() if k.startswith(s + "-") and k in truth]
        named_rows = [(k, v) for k, v in rows if "name" in v]
        ok = [k for k, v in named_rows if v["name"] == truth[k]]
        print("validate", s, "cards", len(rows), "named", len(named_rows), "name right", len(ok),
              "wrong", [(k, v["name"], truth[k]) for k, v in named_rows if v["name"] != truth[k]][:12])
    result = {k: v for k, v in result.items() if k.split("-")[0] not in validate or k not in truth}
    tally = {k: v for k, v in tally.items() if k not in validate}
json.dump({"thresholds": {"en": [EN_SURE, EN_GAP], "set": [SET_SIM, SET_GAP], "ja": [JA_SURE, JA_GAP]}, "counterparts": counterpart,
           "cards": result, "tally": tally}, open(out, "w"), ensure_ascii=False, indent=0)
print(json.dumps(counterpart))
print(json.dumps(tally))
print("total", {k: sum(t[k] for t in tally.values()) for k in ("identified", "unsure", "none")})
