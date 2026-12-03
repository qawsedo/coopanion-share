#!/usr/bin/env bash
set -euo pipefail

commit="${1:?source commit required}"
archive="${2:?source archive required}"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]]
test -s "$archive"

root=/opt/coopanion-sync-domain-v2
releases="${root}/releases"
stage="${releases}/${commit}"
mkdir -p "$releases"
if [[ ! -f "${stage}/.deployed-commit" ]]; then
  rm -rf "$stage"
  mkdir -p "$stage"
  tar -xzf "$archive" -C "$stage"
  for name in data core-data downloads extensions backups; do
    target="${root}/sync-server/${name}"
    mkdir -p "$target"
    if [[ ! -e "${stage}/sync-server/${name}" || -L "${stage}/sync-server/${name}" ]]; then
      rm -f "${stage}/sync-server/${name}"
      ln -s "$target" "${stage}/sync-server/${name}"
    fi
  done
  test -f "${root}/sync-server/.env"
  ln -sfn "${root}/sync-server/.env" "${stage}/sync-server/.env"
  printf '%s\n' "$commit" > "${stage}/.deployed-commit"
fi

compose() {
  local release="$1"
  local image_version="$2"
  SYNC_IMAGE_VERSION="$image_version" SYNC_IMAGE_COMMIT="$image_version" docker compose \
    --project-directory "${release}/sync-server" \
    --env-file "${release}/sync-server/.env" \
    --project-name coopanion-sync-domain-v2 \
    --file "${release}/sync-server/docker-compose.yml" "${@:3}"
}

compose "$stage" "$commit" config --quiet
compose "$stage" "$commit" build core sync
previous="$(readlink -f "${root}/current" 2>/dev/null || printf '%s' "$root")"
ln -sfn "$stage" "${root}/current.next"
mv -Tf "${root}/current.next" "${root}/current"
if ! compose "$stage" "$commit" up -d --wait --wait-timeout 180 core sync \
  || ! curl --fail --silent --show-error --max-time 20 https://desk-share.axxdww.top/healthz >/dev/null \
  || ! curl --fail --silent --show-error --max-time 20 https://desk-share.axxdww.top/ | grep -q 'Coopanion'; then
  if [[ "$previous" == "$root" ]]; then
    ln -sfn "$root" "${root}/current.rollback"
  else
    ln -sfn "$previous" "${root}/current.rollback"
  fi
  mv -Tf "${root}/current.rollback" "${root}/current"
  if [[ "$previous" == "$root" ]]; then
    docker compose --project-directory "${root}/sync-server" --env-file "${root}/sync-server/.env" --project-name coopanion-sync-domain-v2 --file "${root}/sync-server/docker-compose.yml" up -d --wait --wait-timeout 180 core sync
  else
    previous_commit="$(basename "$previous")"
    compose "$previous" "$previous_commit" up -d --wait --wait-timeout 180 core sync
  fi
  exit 1
fi
rm -f "$archive"
