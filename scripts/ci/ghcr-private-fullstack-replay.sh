#!/usr/bin/env bash
# #356D2 — Provenance-checked private GHCR pull and isolated rollback.
# GitHub-HOSTED throwaway PR runner only. No production host, secrets or SSH.
set -Eeuo pipefail
set +x
umask 077
die() { echo "BLOCKED: GHCR fullstack registry lab: $*" >&2; exit 2; }

[[ "${GITHUB_ACTIONS:-}" == true &&
   "${RUNNER_ENVIRONMENT:-}" == github-hosted &&
   "${GITHUB_REPOSITORY:-}" == ismd5/myapp &&
   "${GITHUB_EVENT_NAME:-}" == pull_request ]] ||
   die "only authorized same-repo GitHub-hosted pull request runner is supported"
[[ "${GITHUB_RUN_ID:-}" =~ ^[1-9][0-9]{5,18}$ &&
   "${GITHUB_RUN_ATTEMPT:-}" =~ ^[1-9][0-9]{0,3}$ ]] ||
   die "unexpected GitHub runner identity"
test "$(id -un)" != root || die "do not execute as root"
command -v docker >/dev/null && docker info >/dev/null && docker compose version >/dev/null ||
  die "Docker engine / Compose unavailable"
test "$(df -Pk / | awk 'NR==2 {print $4}')" -gt 8388608 ||
  die "at least 8 GiB host disk free required before pulling pinned images"

base_sha=b851379fa3f09b6f9eca0d05b477e61dd34b7aea
candidate_sha=6a204aa0a300935c694afb286788cbf0982087e5
base=ghcr.io/ismd5/myapp@sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660
candidate=ghcr.io/ismd5/myapp@sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9
mongo=docker.io/library/mongo@sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4
redis=docker.io/library/redis@sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537
test "$base" != "$candidate" || die "baseline and candidate digests match"

verify_remote() {
  local ref="$1" expected="${1##*@}"
  docker buildx imagetools inspect --raw "$ref" |
    python3 -c '
import hashlib,sys,json
expected=sys.argv[1]
raw=sys.stdin.buffer.read()
assert hashlib.sha256(raw).hexdigest()==expected.split(":")[1], "immutable OCI digest mismatch"
doc=json.loads(raw)
assert doc.get("schemaVersion")==2, "missing OCI schema"
print("REGISTRY_RAW_MANIFEST_SHA256_PASS")
' "$expected"
}
echo "== Verify exact immutable GHCR and Docker Hub OCI manifests =="
for ref in "$base" "$candidate" "$mongo" "$redis"; do verify_remote "$ref"; done

echo "== Pull only four pinned image digests (no mutable tags or build) =="
for ref in "$base" "$candidate" "$mongo" "$redis"; do
  docker pull --platform linux/amd64 "$ref" >/dev/null ||
    die "private/public registry digest pull unavailable"
done

for mapping in "$base:$base_sha" "$candidate:$candidate_sha"; do
  ref="${mapping%:*}"; sha="${mapping##*:}"
  rev="$(docker image inspect "$ref" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}')"
  source="$(docker image inspect "$ref" --format '{{ index .Config.Labels "org.opencontainers.image.source" }}')"
  [[ "$rev" == "$sha" && "$source" == https://github.com/ismd5/myapp ]] ||
    die "app image release provenance does not match immutable requested SHA"
done

for ref in "$base" "$candidate" "$mongo" "$redis";do
  plat="$(docker image inspect "$ref" --format '{{.Os}}/{{.Architecture}}')"
  [[ "$plat" == linux/amd64 ]] || die "immutable image platform mismatch"
done
test "$(docker run --rm --network none --entrypoint mongod "$mongo" --version | head -1)" = "db version v7.0.45" ||
  die "unexpected MongoDB runtime version"
docker run --rm --network none --entrypoint redis-server "$redis" --version | grep -Fq "v=8.10.3" ||
  die "unexpected Redis runtime version"

echo "PINNED_PRIVATE_GHCR_PULL_AND_PROVENANCE_PASS"
test "$(df -Pk / | awk 'NR==2 {print $4}')" -gt 6291456 ||
  die "insufficient disk after digest pulls; skip lab rather than risk runner exhaustion"

project="qit356c${GITHUB_RUN_ID}${GITHUB_RUN_ATTEMPT}"
[[ "$project" =~ ^qit356c[a-z0-9]{6,35}$ ]] || die "unsafe Compose project namespace"
test -s scripts/ci/isolated-fullstack-rollout-lab.sh ||
  die "pre-reviewed isolated four-service lab helper absent"

echo "== Execute isolated App+VPS Manager candidate then rollback with synthetic DB/Redis/uploads =="
QIT_LAB_PROJECT="$project" \
QIT_LAB_EXPECT_HOST="$(hostname)" \
QIT_LAB_OUTPUT_DIR="/tmp/qit356c-lab-$project" \
QIT_LAB_BASE_APP_IMAGE="$base" \
QIT_LAB_CANDIDATE_APP_IMAGE="$candidate" \
QIT_LAB_MONGO_IMAGE="$mongo" \
QIT_LAB_REDIS_IMAGE="$redis" \
  bash scripts/ci/isolated-fullstack-rollout-lab.sh

echo "GHCR_PRIVATE_FULLSTACK_ROLLOUT_ROLLBACK_PASS"
{
  echo "## Private registry-backed fullstack rollback (isolated)"
  echo "Both App and VPS Manager were started from trusted immutable GHCR manifests,"
  echo "then rolled back to the original registry-pinned release."
  echo "Synthetic MongoDB, Redis and uploads persisted, with no production access."
  echo "Base SHA: $base_sha"
  echo "Candidate SHA: $candidate_sha"
  echo "All four image references used pinned OCI manifest digests."
  echo "No published ports, no VPS SSH, no deployment, no artifact upload."
} >> "$GITHUB_STEP_SUMMARY"
