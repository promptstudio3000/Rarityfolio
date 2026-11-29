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
[[ -x "$base/venv/bin/python" ]] || python3 -m venv "$base/venv"
"$base/venv/bin/pip" install --quiet --no-cache-dir --disable-pip-version-check -r "$app/requirements.txt"
install -m 0644 "$app/rarityfolio-scan.service" /etc/systemd/system/rarityfolio-scan.service
systemctl daemon-reload
systemctl enable --quiet rarityfolio-scan
systemctl restart rarityfolio-scan
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:4399/health >/dev/null 2>&1; then curl -s http://127.0.0.1:4399/health; echo; exit 0; fi
  sleep 1
done
journalctl -u rarityfolio-scan -n 30 --no-pager; exit 1
