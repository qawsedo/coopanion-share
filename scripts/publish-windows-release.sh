#!/usr/bin/env bash
set -euo pipefail

version="${1:?release version required}"
run_id="${2:?workflow run id required}"
action="${3:-publish}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-share\.[0-9]+$ ]]
[[ "$run_id" =~ ^[0-9]+$ ]]
[[ "$action" == publish || "$action" == rollback || "$action" == cleanup ]]

root=/opt/coopanion-sync-domain-v2/sync-server/downloads
source="/tmp/coopanion-release-${run_id}"
file="Coopanion-Setup-${version}.exe"
staged="${root}/.incoming-${version}-${run_id}"
previous="${root}/.previous"
mkdir -p "$root" "$previous" "$staged"
if [[ "$action" == cleanup ]]; then
  rm -rf "$staged" "$source"
  rm -f "/tmp/publish-windows-release-${run_id}.sh"
  exit 0
fi
if [[ "$action" == rollback ]]; then
  marker="${previous}/latest"
  if [[ -s "$marker" ]]; then
    timestamp="$(<"$marker")"
    [[ "$timestamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
    old_manifest="${previous}/manifest-${timestamp}.json"
    old_file="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["fileName"])' "$old_manifest")"
    install -m 0644 "${previous}/${old_file}-${timestamp}" "${root}/${old_file}"
    install -m 0644 "$old_manifest" "${root}/manifest.json"
    pointer="${previous}/pointer-${timestamp}"
    if [[ -s "$pointer" ]]; then mv -f "$pointer" "$marker"; else rm -f "$marker"; fi
  else
    rm -f "${root}/Coopanion-Setup-${version}.exe" "${root}/manifest.json"
  fi
  curl --fail --silent --show-error --max-time 20 https://desk-share.axxdww.top/healthz >/dev/null
  exit 0
fi
test -s "${source}/${file}"
test -s "${source}/manifest.json"

python3 - "$source/manifest.json" "$file" "$version" "${source}/${file}" <<'PY'
import hashlib, json, pathlib, sys
manifest = json.loads(pathlib.Path(sys.argv[1]).read_text())
payload = pathlib.Path(sys.argv[4]).read_bytes()
if manifest.get("version") != sys.argv[3] or manifest.get("arch") != "x64":
    raise SystemExit("release manifest has the wrong version or architecture")
if manifest.get("fileName") != sys.argv[2] or manifest.get("bytes") != len(payload):
    raise SystemExit("release manifest does not match the installer")
if manifest.get("sha256") != hashlib.sha256(payload).hexdigest():
    raise SystemExit("release installer digest mismatch")
PY

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
if [[ -s "${previous}/latest" ]]; then cp "${previous}/latest" "${previous}/pointer-${timestamp}"; fi
if [[ -s "${root}/manifest.json" ]]; then
  cp "${root}/manifest.json" "${previous}/manifest-${timestamp}.json"
  old_file="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["fileName"])' "${root}/manifest.json")"
  test -s "${root}/${old_file}"
  cp "${root}/${old_file}" "${previous}/${old_file}-${timestamp}"
fi
printf '%s\n' "$timestamp" > "${previous}/latest.next"
mv -f "${previous}/latest.next" "${previous}/latest"
install -m 0644 "${source}/${file}" "${staged}/${file}"
install -m 0644 "${source}/manifest.json" "${staged}/manifest.json"
mv -f "${staged}/${file}" "${root}/${file}"
mv -f "${staged}/manifest.json" "${root}/manifest.json"

if ! curl --fail --silent --show-error --max-time 20 https://desk-share.axxdww.top/healthz >/dev/null \
  || ! curl --fail --silent --show-error --max-time 20 https://desk-share.axxdww.top/ | grep -q 'Coopanion'; then
  if [[ -s "${previous}/manifest-${timestamp}.json" ]]; then
    old_file="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["fileName"])' "${previous}/manifest-${timestamp}.json")"
    cp "${previous}/${old_file}-${timestamp}" "${root}/${old_file}"
    cp "${previous}/manifest-${timestamp}.json" "${root}/manifest.json"
  else
    rm -f "${root}/${file}" "${root}/manifest.json"
  fi
  exit 1
fi
