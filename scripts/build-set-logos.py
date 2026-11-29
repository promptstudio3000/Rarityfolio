"""Build locally served set logos and their provenance manifest.

Usage: python3 scripts/build-set-logos.py INPUT.json [--missing ID=REASON ...]
INPUT is a list of {id, file, source, reference, kind} records (kind: logo or symbol) for sets
of data/catalog.json.gz. Writes public/assets/sets/<id>.webp and data/set-logos.json.
Existing logo files listed in public/assets/featured.json are not touched.
"""
import argparse
import gzip
import hashlib
import io
import json
import re
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--missing", action="append", default=[])
    args = parser.parse_args()
    with gzip.open(ROOT / "data" / "catalog.json.gz") as fh:
        sets = {s["id"] for s in json.load(fh)["sets"]}
    featured = json.loads((ROOT / "public/assets/featured.json").read_text())["logos"]
    out = {}
    for row in json.loads(args.input.read_text()):
        sid = row["id"]
        if sid not in sets or sid in featured or not re.fullmatch(r"[\w.-]+", sid):
            raise ValueError("Unexpected set " + sid)
        if row["kind"] not in ("logo", "symbol") or not all(row[k].startswith("https://") for k in ("source", "reference")):
            raise ValueError("Bad provenance for " + sid)
        original = Path(row["file"]).read_bytes()
        target = ROOT / "public/assets/sets" / (sid + ".webp")
        with Image.open(io.BytesIO(original)) as image:
            image.load()
            if image.format == "WEBP" and image.width <= 600:
                target.write_bytes(original)
            else:
                image = image.convert("RGBA")
                image.thumbnail((480, 480), Image.Resampling.LANCZOS)
                image.save(target, "WEBP", quality=90, method=4)
        out[sid] = dict(asset="/assets/sets/" + sid + ".webp", kind=row["kind"], source=row["source"],
                        reference=row["reference"], source_sha256=hashlib.sha256(original).hexdigest())
    missing = []
    for item in args.missing:
        sid, reason = item.split("=", 1)
        if sid not in sets or sid in out or not re.fullmatch(r"[a-z_]+", reason):
            raise ValueError("Bad missing entry " + item)
        missing.append(dict(id=sid, reason=reason))
    body = dict(sets=dict(sorted(out.items())), missing=missing)
    body = dict(version=hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16], **body)
    (ROOT / "data/set-logos.json").write_text(json.dumps(body, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(out)} set logos, {len(missing)} documented without a logo")


if __name__ == "__main__":
    main()
