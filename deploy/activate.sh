#!/usr/bin/env bash
# Run on the PromptStudio host with the archive, SHA-256, and a unique release ID.
set -euo pipefail
archive=$1; digest=$2; release=$3
verifier=${4:-}; collection=${5:-}; collector=${6:-}; provider_id=${7:-}; confirmed=${8:-}
[[ "$release" =~ ^[A-Za-z0-9_-]+$ && "$digest" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$digest" "$archive" | sha256sum -c -
# Former POKELANDIA_* names still work for the optional variables below.
RARITYFOLIO_FRONTS_ARCHIVE=${RARITYFOLIO_FRONTS_ARCHIVE:-${POKELANDIA_FRONTS_ARCHIVE:-}}
RARITYFOLIO_FRONTS_SHA256=${RARITYFOLIO_FRONTS_SHA256:-${POKELANDIA_FRONTS_SHA256:-}}
RARITYFOLIO_EXPECTED=${RARITYFOLIO_EXPECTED:-${POKELANDIA_EXPECTED:-}}
base=/opt/ps3000/apps/rarityfolio
unit=/etc/systemd/system/rarityfolio.service
site=/opt/ps3000/config/caddy/rarityfolio.caddy
exec 9>/var/lock/rarityfolio-release.lock
flock -n 9
mkdir -p "$base/releases" "$base/backups"
final="$base/releases/$release"
[[ ! -e "$final" ]]
candidate=$(mktemp -d "$base/releases/.incoming-$release.XXXXXX")
backup_tmp=
cleanup_candidate() {
  if [[ -n "$backup_tmp" ]]; then rm -rf -- "$backup_tmp"; fi
  if [[ -n "$candidate" && "$candidate" != "$final" ]]; then rm -rf -- "$candidate"; fi
}
trap cleanup_candidate EXIT
tar --no-same-owner -xzf "$archive" -C "$candidate"
# Artwork can travel in a separate archive. Both parts are verified before switching releases.
if [[ -n "${RARITYFOLIO_FRONTS_ARCHIVE:-}" ]]; then
  [[ "${RARITYFOLIO_FRONTS_SHA256:-}" =~ ^[a-f0-9]{64}$ ]]
  printf '%s  %s\n' "$RARITYFOLIO_FRONTS_SHA256" "$RARITYFOLIO_FRONTS_ARCHIVE" | sha256sum -c -
  [[ ! -e "$candidate/public/assets/card-fronts" ]]
  tar --no-same-owner -xf "$RARITYFOLIO_FRONTS_ARCHIVE" -C "$candidate"
elif [[ ! -e "$candidate/public/assets/card-fronts" && -d "$base/current/public/assets/card-fronts" ]]; then
  # Releases built by scripts/build-release.mjs leave the artwork out; hard links reuse the
  # verified files of the running release without copying ~1 GB.
  cp -al "$(readlink -f "$base/current")/public/assets/card-fronts" "$candidate/public/assets/card-fronts"
fi
# Archives built on a Mac keep its file modes (often 600); the service user must be able to read
# every file of the release, so normalise them: readable for all, writable only by the owner.
chmod -R u+rwX,go+rX,go-w "$candidate"
if [[ -e "$candidate/data/card-images.json.gz" ]]; then
  /usr/local/bin/node "$candidate/scripts/check-card-images.mjs" "$candidate"
fi
[[ -f "$candidate/server/main.mjs" && -f "$candidate/data/catalog.json.gz" && -s "$candidate/deploy/rarityfolio.service" && -s "$candidate/deploy/rarityfolio.caddy" ]]
/usr/local/bin/node -e 'const fs=require("node:fs");process.exitCode=JSON.parse(fs.readFileSync(process.argv[1])).id===process.argv[2]?0:1' "$candidate/RELEASE.json" "$release"
/usr/local/bin/node --check "$candidate/server/main.mjs"
/usr/local/bin/node "$candidate/scripts/check-release.mjs" "$candidate"
release_mode=$(/usr/local/bin/node -p 'const m=require(process.argv[1]); m.beta?"beta":m.final?"final":"development"' "$candidate/RELEASE.json")
previous=$(readlink "$base/current" || true)
if [[ -n "${RARITYFOLIO_EXPECTED:-}" && "$previous" != "$RARITYFOLIO_EXPECTED" ]]; then
  echo 'Current release changed since preflight' >&2
  exit 1
fi
if [[ -z "$previous" ]]; then
  [[ ! -e "$unit" && ! -e "$site" && ! -e "$base/current" ]]
  if [[ -f /var/lib/rarityfolio/rarityfolio.sqlite ]]; then
    [[ "$(stat -c %U /var/lib/rarityfolio/rarityfolio.sqlite)" == rarityfolio ]]
    /usr/local/bin/node --input-type=module - /var/lib/rarityfolio/rarityfolio.sqlite <<'JS'
import {DatabaseSync} from 'node:sqlite';
const db=new DatabaseSync(process.argv[2],{readOnly:true});
if(db.prepare("SELECT count(*) n FROM meta WHERE key IN ('catalog','products')").get().n!==2) process.exit(1);
db.close();
JS
  fi
  if ss -Hlt 'sport = :4397' | rg -q .; then echo 'Port already in use' >&2; exit 1; fi
fi
[[ ! -e "$base/backups/$release" ]]
backup_tmp=$(mktemp -d "$base/backups/.incoming-$release.XXXXXX")
backup="$backup_tmp"
[[ ! -f "$unit" ]] || cp -a "$unit" "$backup/unit"
[[ ! -f "$site" ]] || cp -a "$site" "$backup/site"
if [[ -f /var/lib/rarityfolio/rarityfolio.sqlite ]]; then
  RARITYFOLIO_DB=/var/lib/rarityfolio/rarityfolio.sqlite /usr/local/bin/node "${previous:-$candidate}/scripts/manage.mjs" backup "$backup/pre-release.sqlite"
fi
tmp="$base/.next-$release"
rollback(){
  trap - ERR
  set +e
  if [[ -n "$previous" ]];then ln -s "$previous" "$tmp-rollback"; mv -Tf "$tmp-rollback" "$base/current"; else systemctl stop rarityfolio; systemctl disable rarityfolio; unlink "$base/current"; fi
  if [[ -f "$backup/unit" ]];then cp -a "$backup/unit" "$unit";else [[ ! -f "$unit" ]] || unlink "$unit";fi
  if [[ -f "$backup/site" ]];then cp -a "$backup/site" "$site";else [[ ! -f "$site" ]] || unlink "$site";fi
  systemctl daemon-reload
  [[ -z "$previous" ]] || systemctl restart rarityfolio
  caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 && systemctl reload caddy
  exit 1
}
if ! getent passwd rarityfolio >/dev/null;then
  useradd --system --user-group --home-dir /var/lib/rarityfolio --no-create-home --shell /usr/sbin/nologin rarityfolio
fi
# Move only a validated candidate into the release namespace; a failed preflight is retryable.
mv -T "$backup_tmp" "$base/backups/$release"
backup_tmp=
backup="$base/backups/$release"
mv -T "$candidate" "$final"
candidate="$final"
trap rollback ERR
ln -s "$candidate" "$tmp"
mv -Tf "$tmp" "$base/current"
install -m 0644 "$candidate/deploy/rarityfolio.service" "$unit"
install -m 0644 "$candidate/deploy/rarityfolio.caddy" "$site"
caddy validate --config /etc/caddy/Caddyfile > "$backup/caddy-validation.log" 2>&1
systemctl daemon-reload
systemctl enable rarityfolio
systemctl restart rarityfolio
ready=0
for i in $(seq 1 50); do
  if curl --max-time 3 -fsS http://127.0.0.1:4397/api/health 2>/dev/null | rg -q '"app":"Rarityfolio".*"ok":true' &&
     curl --max-time 3 -fsS http://127.0.0.1:4397/api/v2/health | /usr/local/bin/node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{try{process.exitCode=JSON.parse(s).release===process.argv[1]?0:1}catch{process.exitCode=1}})' "$release";then ready=1;break;fi
  sleep 1
done
[[ "$ready" == 1 ]]
# Confirm the deployed build and the public help page before accepting beta traffic.
if [[ "$release_mode" == beta ]]; then
  curl --max-time 8 -fsS http://127.0.0.1:4397/api/v2/health |
    /usr/local/bin/node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{const h=JSON.parse(s);process.exitCode=h.beta===true&&h.schema>=39?0:1})'
  curl --max-time 8 -fsS http://127.0.0.1:4397/support | grep -F 'mailto:promptstudio3000@gmail.com' >/dev/null
fi
if [[ -n "$verifier" ]];then
  runuser -u rarityfolio -- env RARITYFOLIO_DB=/var/lib/rarityfolio/rarityfolio.sqlite /usr/local/bin/node "$candidate/scripts/provision-profile.mjs" "$collector" "$provider_id" < "$verifier"
fi
if [[ -n "$collection" ]];then
  runuser -u rarityfolio -- env RARITYFOLIO_DB=/var/lib/rarityfolio/rarityfolio.sqlite /usr/local/bin/node "$candidate/scripts/import-profile.mjs" "$collector" - < "$collection"
fi
if [[ -n "$collector" ]];then
  runuser -u rarityfolio -- env RARITYFOLIO_DB=/var/lib/rarityfolio/rarityfolio.sqlite /usr/local/bin/node "$candidate/scripts/reconcile-collector.mjs" "$collector" "$provider_id" "$confirmed"
fi
# Built-in test account aktimel, copied once from Pokelandia on the same server (scripts/copy-pokelandia-account.mjs).
# Export runs as root (Pokelandia's database), import as rarityfolio; the password hash only travels through the pipe.
# An existing account is left alone, and a failure here never stops the deploy.
pokelandia_db=/var/lib/pokelandia/pokelandia.sqlite
if [[ "$release_mode" == development && -r "$pokelandia_db" ]]; then
  if ! /usr/local/bin/node "$candidate/scripts/copy-pokelandia-account.mjs" export "$pokelandia_db" aktimel |
       runuser -u rarityfolio -- env RARITYFOLIO_DB=/var/lib/rarityfolio/rarityfolio.sqlite /usr/local/bin/node "$candidate/scripts/copy-pokelandia-account.mjs" import; then
    echo '! test account aktimel was not copied from Pokelandia' >&2
  fi
fi
systemctl reload caddy
# The scanner service (deploy/scan-service) reads its code and the catalogue from the running release.
if systemctl is-active --quiet rarityfolio-scan; then
  systemctl try-restart rarityfolio-scan || echo 'Optional scanner restart failed' >&2
fi
printf '%s\n' "$release" > "$backup/activated"
# Keep the disk in check: every release adds ~1 GB (a database backup and an unpacked release).
# The newest RARITYFOLIO_KEEP (default 5) releases stay, the running and the previous release always stay,
# and each kept release keeps its backup.
keep=${RARITYFOLIO_KEEP:-5}
if [[ "$keep" =~ ^[0-9]+$ && "$keep" -ge 2 ]]; then
  running=$(readlink -f "$base/current")
  prior=$([[ -n "$previous" ]] && readlink -f "$previous" || true)
  ls -1dt "$base/releases"/*/ 2>/dev/null | tail -n +"$((keep + 1))" | while read -r old; do
    old=$(readlink -f "${old%/}")
    [[ "$old" == "$running" || "$old" == "$prior" ]] || { echo "Pruned release $(basename "$old")"; rm -rf -- "$old"; }
  done
  # A backup lives exactly as long as its release, so every kept release can still be rolled back.
  # (Directory mtimes of backups and releases drift apart, so sorting each by age kept different sets.)
  for old in "$base/backups"/*/; do
    [[ -d "$old" ]] || continue
    name=$(basename "${old%/}")
    [[ "$name" == "$release" || -d "$base/releases/$name" ]] || { echo "Pruned backup $name (its release is gone)"; rm -rf -- "${old%/}"; }
  done
  echo "Releases kept: $(cd "$base/releases" && ls -1d */ 2>/dev/null | tr -d / | tr '\n' ' ')"
  echo "Backups kept: $(cd "$base/backups" && ls -1d */ 2>/dev/null | tr -d / | tr '\n' ' ')"
fi
echo "Active Rarityfolio release $release"
