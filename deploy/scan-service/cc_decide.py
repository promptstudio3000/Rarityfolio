"""Layer 4 without AI: from the picture's candidates and the number reader's evidence to a decision.
No torch: shared by cc_pipeline.py (PyTorch) and cc_onnx.py (onnxruntime only).

  auto     one card, sure enough to add without asking
  choose   a short list for the user (twins with the same picture, or the evidence disagrees)
  none     no card found (best similarity too low)

Thresholds come from CardCorpus's pipeline.json where it has one; they were checked on 25 photos only.
"""
import gzip, json, re
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

MIN_SIM = 0.70     # below: not a card we know (CardCorpus `junk_sim`)
TWIN = 0.03        # candidates this close to the best are twins (CardCorpus `twin_tie`)
NAME_TWIN = 0.10   # ...and so is a card of the same name this close: a reprint of the same painting, the number decides
SURE_GAP = 0.05    # a lone best this far ahead needs no number to back it
FIT_MARGIN = 1.0   # the number must favour one twin by this much (CTC log-likelihood; CardCorpus `numfit_abstain_margin`)
MIN_VOTES = 5      # a free read counts with this many strips agreeing (CardCorpus `votes_gate`)


def printed_numbers(number, total):
    """How a card's number may be printed at its foot: 12 -> 12/64, GG69 -> GG69/GG70, SWSH212 -> SWSH212."""
    if re.fullmatch(r"\d+", number) and total:
        return [f"{int(number)}/{total}"]
    m = re.fullmatch(r"([A-Z]+)(\d+)", number)
    if m and total:
        return [f"{number}/{m.group(1)}{total}", number]
    return [number]


def printed_numbers_ja(number, total):
    """Japanese prints pad both sides to the same width: 006/165, 001/078; promos print no total."""
    if re.fullmatch(r"\d+", number) and total:
        return [f"{number}/{str(total).zfill(len(number))}"]
    return [number]


def parse(p):
    m = re.fullmatch(r"[A-Z]*(\d+)/[A-Z]*(\d+)", p)
    return (int(m.group(1)), int(m.group(2))) if m else None


class Catalog:
    """Names and printed numbers of our cards (data/catalog.json.gz, data/set-totals.json)."""

    def __init__(self, root):
        cat = json.load(gzip.open(Path(root) / "data/catalog.json.gz"))
        totals = json.load(open(Path(root) / "data/set-totals.json"))["totals"]
        # printed set size as server/scan.mjs uses it; promo sets print no "/total"
        total = {s["id"]: None if "promo" in s["name"].lower() else (totals.get(s["id"]) or s.get("official_count"))
                 for s in cat["sets"]}
        self.cards = {c["id"]: c for c in cat["cards"]}
        self.printed = {cid: printed_numbers(c["number"], total.get(c["set_id"])) for cid, c in self.cards.items()}
        # Japanese cards (ids "ja-<TCGdex id>", server/jp-catalogue.mjs), when the release has them.
        jp = Path(root) / "data/jp-catalog.json.gz"
        if jp.is_file():
            data = json.load(gzip.open(jp))
            official = {s["id"]: s.get("official") for s in data["sets"]}
            for cid, set_id, number, name, *_ in data["cards"]:
                self.cards["ja-" + cid] = {"id": "ja-" + cid, "set_id": "ja-" + set_id, "number": number, "name": name}
                self.printed["ja-" + cid] = printed_numbers_ja(str(number), official.get(set_id))

    def name(self, cid):
        return self.cards.get(cid, {}).get("name")

    def nd_numbers(self, cid):
        return [p for p in self.printed.get(cid, []) if "/" in p]

    def matches(self, cid, read):
        """Does a free read agree with the card's printed number? None without a read."""
        if not read:
            return None
        return any(read["text"] == p or (read["n"] and parse(p) == (read["n"], read["d"])) for p in self.printed.get(cid, []))


def twins_of(cands, catalog):
    best, name = cands[0][1], catalog.name(cands[0][0])
    return [c for c, s in cands if best - s <= TWIN or (best - s <= NAME_TWIN and catalog.name(c) == name)]


def decide(cands, read, fits, catalog):
    """cands: [(card id, similarity)] best first; read: the free read or None; fits: {card id: CTC log-likelihood}."""
    best = cands[0][1]
    if best < MIN_SIM:
        return {"decision": "none", "why": "no known card"}
    read = read if read and read["votes"] >= MIN_VOTES else None
    twins = twins_of(cands, catalog)
    agree = {c: catalog.matches(c, read) for c in twins}
    if len(twins) == 1:
        c = twins[0]
        gap = best - (cands[1][1] if len(cands) > 1 else 0)
        elsewhere = [o for o, _ in cands[1:] if catalog.matches(o, read)]
        if agree[c] is False and elsewhere:  # never against the number
            return {"decision": "choose", "choices": [c] + elsewhere, "why": "number points elsewhere"}
        if gap >= SURE_GAP:
            return {"decision": "auto", "card": c, "why": "picture"}
        if agree[c] or (c in fits and all(fits[c] - fits[o] >= FIT_MARGIN for o, _ in cands[1:4] if o in fits)):
            return {"decision": "auto", "card": c, "why": "picture + number"}
        return {"decision": "choose", "choices": [c for c, _ in cands[:4]], "why": "close call"}
    # twins: the printed number decides, or the user does
    yes = [c for c in twins if agree[c]]
    if len(yes) == 1:
        return {"decision": "auto", "card": yes[0], "why": "twins, free read", "twins": twins}
    ranked = sorted((c for c in twins if c in fits), key=lambda c: -fits[c])
    if len(ranked) == len(twins) and fits[ranked[0]] - fits[ranked[1]] >= FIT_MARGIN and agree.get(ranked[0]) is not False:
        return {"decision": "auto", "card": ranked[0], "why": "twins, number fit", "twins": twins}
    return {"decision": "choose", "choices": twins[:10], "why": "twins, number unsure", "twins": twins}


# ---------------------------------------------------------------- evaluation helpers (both runtimes)
def load(path):
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    s = 3000 / max(img.size)
    return img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS) if s < 1 else img


def evaluate(scanner, manifest, out=None):
    rows, tally = [], {"auto_ok": 0, "auto_wrong": 0, "choose_with_truth": 0, "choose_without": 0, "none": 0}
    for it in json.load(open(manifest)):
        r = scanner.scan(load(it["file"])); truth = it["truth"]
        if r["decision"] == "auto":
            k = "auto_ok" if r["card"] == truth else "auto_wrong"
        elif r["decision"] == "choose":
            k = "choose_with_truth" if truth in r["choices"] else "choose_without"
        else:
            k = "none"
        tally[k] += 1
        ms = {a: round(b * 1000) for a, b in r["t"].items()}
        rd = r.get("read")
        print(f"{it['label']:32} {k:18} {r.get('card') or r.get('choices')} why={r.get('why')} "
              f"read={rd and rd['text']}/{rd and rd['votes']} top={r['candidates'][0]} {ms}", flush=True)
        rows.append({"label": it["label"], "truth": truth, "outcome": k, **{a: b for a, b in r.items() if a != "t"}, "ms": ms})
    tally["median_ms_total"] = float(np.median([sum(r["ms"].values()) for r in rows]))
    print(json.dumps(tally))
    if out:
        json.dump({"tally": tally, "rows": rows}, open(out, "w"), indent=1, default=str)
    return tally
