#!/usr/bin/env python3
"""Pictures of sealed Pokémon products (boosters, booster boxes, Elite Trainer Boxes, booster bundles).

Source: https://github.com/1niceroli/ptcg-assets, a community collection of product pictures sorted by
set. It names no licence; the pictures belong to The Pokémon Company. Lubos's rule for community
sources (30. 11. 2026): credit and link the source, say the app is unofficial, never sell the pictures,
take them down at once when the owner asks (server/takedown.mjs covers this folder too).

Writes public/assets/card-fronts/sealed/<set>/*.webp with a .thumb.webp each (gitignored, shipped like
card art) and data/sealed-images.json (committed), which says which product shows which pictures.
server/sealed-images.mjs uses a picture only when its file is there.

Usage:
  GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/1niceroli/ptcg-assets DIR
  python3 scripts/build-sealed-images.py DIR      (needs Pillow)
"""
import gzip
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
REPO = "https://github.com/1niceroli/ptcg-assets"
# Catalogue set → folder, where the names differ beyond "sv03.5" → "sv3pt5".
FOLDERS = {
    "lc": "base6", "sm3.5": "sm35", "sm7.5": "sm75", "swsh3.5": "swsh35", "swsh4.5": "swsh45",
    "swsh10.5": "pgo", "sv10.5b": "zsv10pt5", "sv10.5w": "rsv10pt5", "30th": "me6pt5",
}
# Two boxes in one set: which file shows which product.
TRAINER_BOXES = {
    "tcg-126091": "elite-trainer-box.png", "tcg-126089": "elite-trainer-box2.png",  # Lunala, Solgaleo
    "tcg-155663": "elite-trainer-box.png", "tcg-155664": "elite-trainer-box2.png",  # Dawn Wings, Dusk Mane
    "tcg-206038": "elite-trainer-box.png", "tcg-206039": "elite-trainer-box2.png",  # Zacian, Zamazenta
    "tcg-229284": "elite-trainer-box.png", "tcg-229285": "elite-trainer-box2.png",  # Single, Rapid Strike
    "tcg-236260": "elite-trainer-box.png", "tcg-236261": "elite-trainer-box2.png",  # Ice, Shadow Rider
    "tcg-242434": "elite-trainer-box.png", "tcg-242443": "elite-trainer-box2.png",  # Flareon…, Glaceon…
    "tcg-478336": "elite-trainer-box-svp-13.png", "tcg-478335": "elite-trainer-box-svp-14.png",  # Miraidon, Koraidon
    "tcg-512815": "elite-trainer-box.png", "tcg-512813": "elite-trainer-box2.png",  # Roaring Moon, Iron Valiant
    "tcg-532845": "elite-trainer-box-svp-97.png", "tcg-532848": "elite-trainer-box-svp-98.png",  # Wake, Leaves
    "tcg-648394": "elite-trainer-box.png", "tcg-644279": "elite-trainer-box2.png",  # Lucario, Gardevoir
    "tcg-97747": "elite-trainer-box.png", "tcg-97748": "elite-trainer-box2.png",  # Xerneas, Yveltal
    "tcg-97762": "elite-trainer-box.png", "tcg-97763": "elite-trainer-box2.png",  # Groudon, Kyogre
    "tcg-107106": "elite-trainer-box.png", "tcg-107107": "elite-trainer-box2.png",  # Mewtwo X, Y
    "tcg-123447": "elite-trainer-box.png", "tcg-123448": "elite-trainer-box2.png",  # Charizard, Blastoise
}
# Boosters sold as one artwork.
ONE_ART = {"tcg-504697": "Alakazam", "tcg-504698": "Delphox", "tcg-504699": "Lugia", "tcg-504700": "Zygarde"}
SHADOWLESS = {"tcg-138131", "tcg-138132"}  # Base Set (Shadowless) has no catalogue set of its own
DUPLICATES = {"dv1/packshots/Dragon_Vault_Booster_Rayquaza.webp"}  # the same artwork, smaller
# Other goods that only share the product kind.
OTHER = re.compile(r"mini|3-card|\bpin\b|portfolio|promo|carton|costco|sam's|dollar general|\bplus\b|"
                   r"pok[eé]mon center|enhanced|\bcase\b", re.I)
EDITION = re.compile(r"\[(1st Edition|Unlimited Edition)\]")


def read(name):
    raw = (ROOT / "data" / name).read_bytes()
    return json.loads(gzip.decompress(raw) if name.endswith(".gz") else raw)


def folder_of(set_id):
    if set_id in FOLDERS:
        return FOLDERS[set_id]
    m = re.fullmatch(r"(sv|swsh|me)0?(\d+)(?:\.5)?", set_id)
    return m[1] + m[2] + ("pt5" if set_id.endswith(".5") else "") if m else set_id


def main():
    source = Path(sys.argv[1]).resolve()
    commit = subprocess.check_output(["git", "-C", str(source), "rev-parse", "HEAD"], text=True).strip()
    out = ROOT / "public/assets/card-fronts/sealed"
    files = {}

    def width(path):
        with Image.open(path) as im:
            return im.width

    def packs(folder):
        found = [p for p in (source / folder / "packshots").glob("*")
                 if str(p.relative_to(source)) not in DUPLICATES and "fallback" not in p.name]
        # The sharpest artwork first; from 400 px on they are equally good.
        return sorted(found, key=lambda p: (-min(width(p), 400), p.name))

    def publish(path, set_id):
        """Converts one picture (once) and returns its public address."""
        rel = str(path.relative_to(source))
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        kind = "pack" if "/packshots/" in rel else path.stem.split("-s")[0].split("-m")[0].split("-x")[0]
        asset = f"/assets/card-fronts/sealed/{set_id}/{kind}-{digest[:12]}.webp"
        if asset not in files:
            target = ROOT / "public" / asset[1:]
            target.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(path) as im:
                im = im.convert("RGBA")
                box = im.getchannel("A").getbbox()  # trim the transparent border
                im = im.crop(box) if box else im
                im.thumbnail((640, 900), Image.Resampling.LANCZOS)
                im.save(target, "WEBP", quality=86, method=4)
                im.thumbnail((292, 292), Image.Resampling.LANCZOS)
                im.save(target.with_suffix(".thumb.webp"), "WEBP", quality=82, method=4)
            files[asset] = {"source": f"{REPO}/blob/{commit}/{quote(rel)}", "source_sha256": digest}
        return asset

    products, missing, seen = {}, {}, set()
    rows = read("products.json.gz")["products"] + read("origin-products.json")["products"] + read("catalog-products.json.gz")["products"]
    for p in rows:
        kind, name, pid = p["kind"], p["name"], p["id"]
        if pid in seen or kind not in ("Booster Pack", "Sleeved Booster", "Booster Box", "Elite Trainer Box", "Booster Bundle"):
            continue
        seen.add(pid)
        set_id = "base1" if pid in SHADOWLESS else p.get("set_id") or ""
        if not set_id or OTHER.search(name):
            missing[pid] = "other_product"
            continue
        folder = source / folder_of(set_id)
        entry = {}
        if kind in ("Booster Pack", "Sleeved Booster"):
            art = packs(folder.name) if folder.is_dir() else []
            if pid in ONE_ART:
                art = [a for a in art if ONE_ART[pid] in a.name]
            if art:
                entry["pictures"] = [publish(a, set_id) for a in art]
            if kind == "Sleeved Booster":
                entry["note"] = "sleeve"  # the picture shows the pack without its cardboard sleeve
        else:
            if kind == "Elite Trainer Box":
                boxes = sorted(folder.glob("elite-trainer-box*.png"))
                file = folder / TRAINER_BOXES[pid] if pid in TRAINER_BOXES else boxes[0] if len(boxes) == 1 else None
            else:
                file = folder / ("display.png" if kind == "Booster Box" else "booster-bundle.png")
            if file and file.is_file():
                entry["pictures"] = [publish(file, set_id)]
        if not entry.get("pictures"):
            missing[pid] = "no_picture"
            continue
        # The stamp of the 1st Edition decides the price, so these products keep the exact picture they
        # have and only add the artworks behind it.
        if EDITION.search(name):
            entry["note"] = "edition"
        products[pid] = entry
    body = {"source": REPO, "commit": commit, "products": dict(sorted(products.items())), "files": dict(sorted(files.items())), "missing": dict(sorted(missing.items()))}
    body = {"version": hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16], **body}
    (ROOT / "data/sealed-images.json").write_text(json.dumps(body, indent=1, ensure_ascii=False) + "\n")
    # Pictures of an earlier run that no product uses any more.
    for old in out.glob("*/*.webp"):
        if old.parent.name != "ygo" and "/" + str(old.relative_to(ROOT / "public")).replace(".thumb.webp", ".webp") not in files:
            old.unlink()
    print(len(products), "products,", len(files), "pictures,", len(missing), "without one")


if __name__ == "__main__":
    main()
