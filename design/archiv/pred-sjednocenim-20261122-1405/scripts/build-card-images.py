"""Build locally served catalogue and detail images using identity-checked source records.

Usage: python3 scripts/build-card-images.py INPUT.json OUTPUT_DIRECTORY
INPUT is a list of {id, set_id, name, number, file, source, reference} records.
The output includes the complete provenance manifest and both WebP sizes.
"""
import argparse
import gzip
import hashlib
import io
import json
import re
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent


def encode(task):
    row, destination = task
    original = Path(row["file"]).read_bytes()
    fingerprint = hashlib.sha256(original).hexdigest()
    with Image.open(io.BytesIO(original)) as input_image:
        input_image.load()
        image = ImageOps.exif_transpose(input_image)
        width, height = image.size
        ratio = min(width, height) / max(width, height)
        if min(width, height) < 165 or not 0.54 <= ratio <= 0.88:
            raise ValueError(f"Unexpected card dimensions for {row['id']}: {width}x{height}")
        base = Path("assets/card-fronts") / row["set_id"] / (row["id"] + "-" + fingerprint[:12])
        detail = destination / (str(base) + ".webp")
        thumb = destination / (str(base) + ".thumb.webp")
        detail.parent.mkdir(parents=True, exist_ok=True)
        if not detail.is_file():
            if input_image.format == "WEBP" and max(width, height) <= 1100 and input_image.getexif().get(274, 1) == 1:
                detail.write_bytes(original)
            else:
                image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
                image.save(detail, "WEBP", quality=89, method=3)
        if not thumb.is_file():
            image.thumbnail((292, 292), Image.Resampling.LANCZOS)
            image.save(thumb, "WEBP", quality=83, method=3)
    return dict(id=row["id"], set_id=row["set_id"], name=row["name"], number=row["number"],
                asset="/" + str(base) + ".webp", source=row["source"], reference=row["reference"],
                source_sha256=fingerprint)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--workers", type=int, default=5)
    args = parser.parse_args()
    rows = json.loads(args.input.read_text())
    cards = {}
    for name in ("catalog", "collector"):
        with gzip.open(ROOT / "data" / (name + ".json.gz")) as fh:
            cards.update({c["id"]: c for c in json.load(fh)["cards"]})
    used = set()
    for r in rows:
        card = cards[r["id"]]
        if (r["id"] in used or not all(re.fullmatch(r"[\w.-]+", r[k]) and r[k] not in (".", "..") for k in ("id","set_id"))
                or any(card[k] != r[k] for k in ("set_id","name","number"))
                or not all(r[k].startswith("https://") for k in ("source","reference"))):
            raise ValueError("Card identity mismatch: " + r["id"])
        used.add(r["id"])
    with ProcessPoolExecutor(args.workers) as pool:
        outputs = list(pool.map(encode, [(r,args.output) for r in rows], chunksize=12))
    outputs.sort(key=lambda c:c["id"])
    version = hashlib.sha256(json.dumps(outputs, sort_keys=True).encode()).hexdigest()[:20]
    manifest = {"version":version, "cards":outputs}
    args.output.mkdir(exist_ok=True, parents=True)
    with (args.output / "card-images.json.gz").open("wb") as raw:
        with gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as out:
            out.write(json.dumps(manifest, ensure_ascii=False, separators=(",",":")).encode())
    print(f"{len(outputs)} card fronts, version {version}", flush=True)


if __name__ == "__main__":
    main()
