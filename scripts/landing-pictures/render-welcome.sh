#!/bin/bash
# Run from the repository root with a fresh RF_RENDER ending in / and prepared t/ textures.
set -euo pipefail
src=scripts/landing-pictures
out=public/assets/landing
: "${RF_RENDER:?set RF_RENDER to a scratch folder containing t/}"
export RF_RENDER="${RF_RENDER%/}/"
threads="${RF_THREADS:-4}"
render() {
  blender -b -t "$threads" --python-exit-code 1 -P "$src/$1.py" -- "${@:2}"
}
for name in welcome welcome-phone card live binder grade pile coin box record; do
  render desks "$name"
  cwebp -quiet -q 85 -m 6 "$RF_RENDER$name.png" -o "$out/desk-$name.webp"
done
cwebp -quiet -q 83 -m 6 -resize 1360 680 "${RF_RENDER}welcome.png" -o "$out/desk-welcome-sm.webp"
node "$src/positions.cjs"
render chooser
for name in books pokemon mtg; do
  cwebp -quiet -q 84 -m 6 "${RF_RENDER}pick-$name.png" -o "$out/pick-$name.webp"
done
for name in coins cars vinyl lego own; do
  dwebp -quiet "$out/tile-$name.webp" -o "${RF_RENDER}tile-$name.png"
  cwebp -quiet -q 84 -m 6 -resize 228 228 "${RF_RENDER}tile-$name.png" -o "$out/pick-$name.webp"
done
sets=(cards coins lego vinyl cars own)
render collect "${sets[@]}"
bash "$src/pack-collect.sh" "${sets[@]}"
