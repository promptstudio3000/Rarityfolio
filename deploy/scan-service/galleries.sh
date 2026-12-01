#!/usr/bin/env bash
# Builds or refreshes the Yu-Gi-Oh! and One Piece picture galleries (gallery.py) from the card pictures
# of the running release, and marks a change (galleries/.changed) so the unit restarts the scan
# service (rarityfolio-scan-gallery.service runs this as rarityfolio, the restart as root). Daily by
# rarityfolio-scan-gallery.timer and once by install.sh. The first build embeds every picture
# (One Piece ~3,000, Yu-Gi-Oh! ~14,000: about half an hour on 2 cores); later runs only new ones.
set -euo pipefail
base=/opt/ps3000/apps/rarityfolio-scan
app=/opt/ps3000/apps/rarityfolio/current
models="${SCAN_MODELS:-$base/models}"
[[ -s "$models/mtg/card-recognizer.onnx" ]] || { echo "no recogniser in $models/mtg: run install.sh first" >&2; exit 0; }
changed=0
for game in op ygo; do
  pics="$app/public/assets/card-fronts/$game"
  [[ -d "$pics" ]] || { echo "$game: no pictures in $pics, skipped"; continue; }
  out=$("$base/venv/bin/python" "$app/deploy/scan-service/gallery.py" --game "$game" --images "$pics" --models "$models" --threads "${SCAN_THREADS:-2}" | tail -1)
  echo "$out"
  [[ "$out" == *"changed=0" ]] || changed=1
done
chmod -R a+rX,go-w "$models/galleries" 2>/dev/null || true
if (( changed )); then touch "$models/galleries/.changed"; fi
