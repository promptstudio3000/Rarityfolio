"""Camera-track experiment: how many pixels across the card do the picture matcher and the number
reader need?  Simulates smaller card sizes (a card further away / a wider lens / a lower video
resolution) by area-downscaling the 25 real test photos, then runs
  P1 "server straighten": identify(photo, quad, number=True)   (single-card /match path, full grid)
  P2 "live path": 256x358 q80 crop -> embed_crops; 640x890 q86 crop -> read_number_for(fast=True)
Read-only on the repository; writes results next to this script.
"""
import io, json, sys, time
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from cc_onnx import OnnxScanner, straighten
from cc_decide import load, MIN_VOTES

R = Path("/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR")
CC = R / "runtime/scan-ml/cardcorpus"
OUT = Path(__file__).parent / "px_results.json"
WIDTHS = [160, 200, 240, 300, 360, 420, 480, 560, 640, 800, 960]


def jpeg(im, q):
    b = io.BytesIO(); im.save(b, "JPEG", quality=q); b.seek(0)
    return Image.open(b).convert("RGB")


def card_width(q):
    q = np.asarray(q, float)
    e = [np.linalg.norm(q[i] - q[(i + 1) % 4]) for i in range(4)]
    return float(min((e[0] + e[2]) / 2, (e[1] + e[3]) / 2))


def main():
    sc = OnnxScanner(CC / "onnx", CC, CC / "catalog-cc.npz", R, threads=4)
    items = json.load(open(R / "runtime/scan-testset/manifest.json"))
    rows = []
    t00 = time.time()
    for it in items:
        img = load(it["file"]); truth = it["truth"]
        found = sc.det(img)
        if not found:
            print("no card", it["label"]); continue
        base = sc.identify(img, found[0][1], number=True)
        q = np.array(base["quad"], np.float32)  # upright quad, photo px
        cw = card_width(q)
        printed = sc.catalog.printed.get(truth)
        rows.append({"label": it["label"], "truth": truth, "variant": "native", "width": round(cw), "path": "P1",
                     "top1": base["candidates"][0][0] == truth, "sim": base["candidates"][0][1], "decision": base["decision"],
                     "card_ok": base.get("card") == truth, "read": base["read"] and base["read"]["text"],
                     "votes": base["read"] and base["read"]["votes"],
                     "read_ok": bool(base["read"] and base["read"]["votes"] >= MIN_VOTES and sc.catalog.matches(truth, base["read"])),
                     "printed": printed})
        print(f"{it['label']:32} native w={cw:6.0f} {base['decision']:6} read={base['read'] and base['read']['text']}/{base['read'] and base['read']['votes']} printed={printed}", flush=True)
        for wt in WIDTHS:
            if wt > cw * 1.02:
                continue
            s = wt / cw
            small0 = img.resize((max(8, round(img.width * s)), max(8, round(img.height * s))), Image.BOX)
            for variant in ("ideal", "soft"):
                small = small0 if variant == "ideal" else small0.filter(ImageFilter.GaussianBlur(0.8))
                qs = q * s
                # P1: server straightens from the frame (single-card flow / full pass)
                r1 = sc.identify(small, qs, number=True)
                rows.append({"label": it["label"], "truth": truth, "variant": variant, "width": wt, "path": "P1",
                             "top1": r1["candidates"][0][0] == truth, "sim": r1["candidates"][0][1], "decision": r1["decision"],
                             "card_ok": r1.get("card") == truth, "read": r1["read"] and r1["read"]["text"],
                             "votes": r1["read"] and r1["read"]["votes"],
                             "read_ok": bool(r1["read"] and r1["read"]["votes"] >= MIN_VOTES and sc.catalog.matches(truth, r1["read"]))})
                # P2: the live path (JS warps bilinear to 256x358 q0.8 and 640x890 q0.86)
                from cc_onnx import persp_coeffs
                def warp(w, h):
                    return small.transform((w, h), Image.PERSPECTIVE, persp_coeffs([(0, 0), (w, 0), (w, h), (0, h)], qs), Image.BILINEAR)
                fast = jpeg(warp(256, 358), 80)
                num = jpeg(warp(640, 890), 86)
                e = sc.embed_crops([fast])[0]
                cands = e["candidates"]
                r2 = sc.read_number_for(num, cands, flipped=e["flipped"], fast=True)
                rows.append({"label": it["label"], "truth": truth, "variant": variant, "width": wt, "path": "P2",
                             "top1": cands[0][0] == truth, "sim": cands[0][1], "quick_decision": e["decision"], "need_number": e["need_number"],
                             "decision": r2["decision"], "card_ok": r2.get("card") == truth, "read": r2["read"] and r2["read"]["text"],
                             "votes": r2["read"] and r2["read"]["votes"],
                             "read_ok": bool(r2["read"] and r2["read"]["votes"] >= MIN_VOTES and sc.catalog.matches(truth, r2["read"]))})
        json.dump(rows, open(OUT, "w"), indent=0)
    print("done in", round(time.time() - t00), "s")


if __name__ == "__main__":
    main()
