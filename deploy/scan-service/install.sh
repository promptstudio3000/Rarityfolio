#!/usr/bin/env bash
# Installs or updates the scanner service on the server (run as root after a release that contains it):
#   bash /opt/ps3000/apps/rarityfolio/current/deploy/scan-service/install.sh [models.tar]
# models.tar: runtime/scan-ml/cardcorpus packed locally (onnx/, models/, pipeline.json, catalog-cc.npz, LICENSE*, NOTICE).
set -euo pipefail
base=/opt/ps3000/apps/rarityfolio-scan
app=/opt/ps3000/apps/rarityfolio/current/deploy/scan-service
install -d -m 0755 "$base" "$base/models"
if [[ -n "${1:-}" ]]; then
  tar -xf "$1" -C "$base/models"
  chown -R root:root "$base/models"; chmod -R a+rX,go-w "$base/models"
fi
for f in onnx/detector.onnx onnx/number.onnx models/heads.safetensors models/number-reader.json pipeline.json catalog-cc.npz; do
  [[ -s "$base/models/$f" ]] || { echo "missing $base/models/$f" >&2; exit 1; }
done
[[ -s "$base/models/onnx/matcher-fp16.onnx" || -s "$base/models/onnx/matcher.onnx" ]] || { echo "missing matcher onnx" >&2; exit 1; }
# Magic picture layer (mtg_print.py): the Tithies card-scanner, Apache-2.0, pinned to one revision and
# checked by sha256. MTG_MODELS=0 skips it; the scanner then reads Magic cards by OCR only.
if [[ "${MTG_MODELS:-1}" != 0 ]]; then
  rev=2ee292bf60391db75462bd3925714972057afed9
  mtg="$base/models/mtg"; install -d -m 0755 "$mtg"
  while read -r sum file; do
    out="$mtg/$(basename "$file")"
    if ! echo "$sum  $out" | sha256sum -c --quiet 2>/dev/null; then
      curl -fsSL --retry 3 -o "$out.part" "https://huggingface.co/tithies/card-scanner/resolve/$rev/$file"
      echo "$sum  $out.part" | sha256sum -c --quiet && mv "$out.part" "$out"
    fi
  done <<'SUMS'
0999262eb77b0ffe36a557e38e36a34ccb825a0556a1a42be699aeb888274074 v2/card-detector.onnx
34b58afad2acaea2fb9ba7faca472dc8999b43df9bd3408a44517c63e679e15b v2/card-recognizer.onnx
6623dc0954e0a7e6fe8cd743eade01c1d2a747571b38dd44202d2fc0ef7acfff v2/index-20261128-2102.bin
d02a8298a0b6ba5192bb2cd54dc967ade8a45650c4ac01e3486086c57fa8b6fb v2/prints-20261128-2102.json.gz
SUMS
  # The repository has no LICENSE file: the model card declares Apache-2.0, its text ships with us.
  install -m 0644 "$app/TITHIES-LICENSE" "$mtg/LICENSE"
  curl -fsSL --retry 3 -o "$mtg/README.md" "https://huggingface.co/tithies/card-scanner/resolve/$rev/README.md" || true
  chmod -R a+rX,go-w "$mtg"
fi
[[ -x "$base/venv/bin/python" ]] || python3 -m venv "$base/venv"
"$base/venv/bin/pip" install --quiet --no-cache-dir --disable-pip-version-check -r "$app/requirements.txt"
install -m 0644 "$app/rarityfolio-scan.service" /etc/systemd/system/rarityfolio-scan.service
# The gallery build runs as rarityfolio and writes only here.
install -d -m 0755 -o rarityfolio -g rarityfolio "$base/models/galleries"
chown -R rarityfolio:rarityfolio "$base/models/galleries"
install -m 0644 "$app/rarityfolio-scan-gallery.service" /etc/systemd/system/rarityfolio-scan-gallery.service
install -m 0644 "$app/rarityfolio-scan-gallery.timer" /etc/systemd/system/rarityfolio-scan-gallery.timer
systemctl daemon-reload
systemctl enable --quiet rarityfolio-scan
systemctl enable --quiet --now rarityfolio-scan-gallery.timer
systemctl restart rarityfolio-scan
# Yu-Gi-Oh! and One Piece picture galleries: built in the background (the first build takes about
# half an hour), the service restarts by itself when they are ready. GALLERIES=0 skips it.
if [[ "${GALLERIES:-1}" != 0 ]]; then systemctl start --no-block rarityfolio-scan-gallery.service; fi
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:4399/health >/dev/null 2>&1; then curl -s http://127.0.0.1:4399/health; echo; exit 0; fi
  sleep 1
done
journalctl -u rarityfolio-scan -n 30 --no-pager; exit 1
