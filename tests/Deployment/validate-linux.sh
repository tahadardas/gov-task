#!/usr/bin/env bash
set -euo pipefail
# Local disposable validation only. Never publishes a port or deploys to a host.
root="$(cd "$(dirname "$0")/../.." && pwd)"
docker_bin="${DOCKER_BIN:-docker}"
if ! command -v "$docker_bin" >/dev/null 2>&1 && [[ ! -x "$docker_bin" ]]; then
  echo 'Docker CLI unavailable; supply DOCKER_BIN and a local authorized test daemon.' >&2
  exit 1
fi
[[ -n "${DOCKER_HOST:-}" ]] || { echo 'Set an explicit local test DOCKER_HOST; do not use a personal default context.' >&2; exit 1; }
[[ "$DOCKER_HOST" == unix://* ]] || { echo 'Only a local Unix-socket daemon is permitted by this validation script.' >&2; exit 1; }
base_dir="${OPENCODE_TEST_TEMP:-${TMPDIR:-/tmp}/opencode}"
mkdir -p "$base_dir"
work="$(mktemp -d "$base_dir/govtask-linux-XXXXXX")"
chmod 700 "$work"
trap 'result=$?; if [[ $result -ne 0 ]]; then [[ ! -f "$work/validation.log" ]] || cat "$work/validation.log"; printf "Validation failed; evidence retained at %s\n" "$work" >&2; fi' EXIT
export DOCKER_CONFIG="$work/docker-config"
mkdir -m 700 "$DOCKER_CONFIG"
base_tag="mcr.microsoft.com/dotnet/aspnet:10.0-noble"
"$docker_bin" pull "$base_tag"
base_digest="$("$docker_bin" image inspect "$base_tag" --format '{{index .RepoDigests 0}}')"
[[ "$base_digest" == *@sha256:* ]] || { echo 'No immutable base-image digest; stop.' >&2; exit 1; }
printf '%s\n' "$base_digest" > "$work/base-image-digest.txt"
for file in govtask-api.service govtask-nginx.service nginx-main.conf.template nginx.conf.template; do
  cp "$root/deploy/linux/$file" "$work/$file"
done
cp "$root/tests/Deployment/Dockerfile" "$work/Dockerfile"
image="govtask-linux-validation:$(date -u +%Y%m%d%H%M%S)"
"$docker_bin" build --build-arg "BASE_IMAGE=$base_digest" --tag "$image" "$work"
"$docker_bin" run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$image" \
  > "$work/validation.log" 2>&1
"$docker_bin" run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  --user govtask-proxy "$image" nginx -t -c /etc/govtask/nginx.conf \
  >> "$work/validation.log" 2>&1
cat "$work/validation.log"
printf 'Linux validation completed. Evidence: %s\n' "$work"
# Keep the tagged test image/evidence for inspection; never prune user images/data.
