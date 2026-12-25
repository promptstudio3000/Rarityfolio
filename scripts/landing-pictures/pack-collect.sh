#!/bin/bash
set -euo pipefail
out=public/assets/landing
for kind in "$@"; do
  dir="${RF_RENDER:?set RF_RENDER to your scratch directory}/$kind"
  [[ -s "$dir/27.png" && -s "$dir/still.png" ]]
  cwebp -quiet -q 87 -m 5 "$dir/still.png" -o "$out/shelf-$kind.webp"
  img2webp -loop 1 -lossy -q 79 -m 4 -d 55 "$dir"/[0-9][0-9].png -o "$out/move-$kind.webp"
done
