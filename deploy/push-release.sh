#!/usr/bin/env bash
# Uploads a release built by scripts/build-release.mjs and activates it on the PromptStudio host.
# Usage: deploy/push-release.sh SSH_HOST [runtime/releases/pokelandia-ID.tar.gz [card-fronts-ID.tar]]
# Without a fronts archive, activate.sh hard-links card art from the running release; that only
# passes its check when data/card-images.json.gz is unchanged. After catalogue changes build with
# `node scripts/build-release.mjs --with-fronts` and pass the card-fronts-*.tar it writes.
# The host account needs sudo for deploy/activate.sh (systemd, Caddy, /opt/ps3000).
set -euo pipefail
cd "$(dirname "$0")/.."
host=${1:?SSH host}
archive=${2:-$(ls -t runtime/releases/pokelandia-*.tar.gz | head -1)}
fronts=${3:-}
[[ -f "$archive" && -f "$archive.sha256" ]]
sha=$(cut -d' ' -f1 "$archive.sha256")
name=$(basename "$archive")
id=${name#pokelandia-}
id=${id%.tar.gz}
[[ "$sha" =~ ^[a-f0-9]{64}$ && "$id" =~ ^[A-Za-z0-9_-]+$ ]]
env_fronts=''
if [[ -n "$fronts" ]]; then
  [[ -f "$fronts" && -f "$fronts.sha256" ]]
  fsha=$(cut -d' ' -f1 "$fronts.sha256")
  [[ "$fsha" =~ ^[a-f0-9]{64}$ ]]
  fname=$(basename "$fronts")
  need=$(( $(stat -f %z "$fronts" 2>/dev/null || stat -c %s "$fronts") * 2 / 1048576 + 512 ))
  free=$(ssh "$host" "df -Pm /opt/ps3000/apps/pokelandia | awk 'NR==2{print \$4}'")
  (( free > need )) || { echo "Not enough space on $host: ${free} MB free, ${need} MB needed" >&2; exit 1; }
  env_fronts="POKELANDIA_FRONTS_ARCHIVE=/tmp/$fname POKELANDIA_FRONTS_SHA256=$fsha"
fi
expected=$(ssh "$host" readlink /opt/ps3000/apps/pokelandia/current || true)
echo "Release $id → $host (current: ${expected:-none})${fronts:+ with $fname}"
scp "$archive" deploy/activate.sh ${fronts:+"$fronts"} "$host:/tmp/"
ssh -t "$host" "sudo env POKELANDIA_EXPECTED='$expected' $env_fronts bash /tmp/activate.sh /tmp/$name $sha $id && rm -f /tmp/$name ${fronts:+/tmp/$fname}"
curl -fsS https://pokelandia.promptstudio3000.com/api/v2/health
echo
