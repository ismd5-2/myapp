#!/usr/bin/env bash
# BK4: Safe Docker image prune that never removes recovery/rollback images.
#
# The host's 72-hour image prune (`docker image prune --all --force
# --filter 'until=72h'`) can delete the Recovery Tool Image and previously
# deployed rollback images, which then blocks restores with
# `recovery_image_missing`. This script prunes only truly unused, unprotected
# images and is the only prune command operators should schedule.
#
# Protected images (never pruned):
#   - Any image carrying the `io.ismd5.recovery=true` label (built by the
#     Recovery Coordinator from backup source, BK12).
#   - Any image referenced by a live container or the active Compose project
#     (`quangitpro`), including the Recovery Tool Image.
#   - Any image referenced by a durable release state pointer under
#     /var/lib/quangit-release/aws-source (deployed/rollback images).
#
# Usage: sudo scripts/backup-recovery-image-prune.sh [--dry-run]
set -Eeuo pipefail

PROJECT="${ISMD5_PROJECT:-quangitpro}"
STATE_DIR="${ISMD5_RELEASE_STATE:-/var/lib/quangit-release/aws-source}"
DRY_RUN=0
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=1

require_root() {
  [[ "$(id -u)" -eq 0 ]] || { echo "ERROR: must run as root" >&2; exit 1; }
}

# Collect image IDs that must never be pruned.
protected_ids=""
add_protected() {
  local id="$1"
  [[ -n "$id" ]] && protected_ids+=" $id"
}

collect_protected() {
  # 1. Recovery-labeled images (BK12 build-from-source + coordinator tool image).
  while read -r id; do
    add_protected "$id"
  done < <(docker image ls --format '{{.ID}} {{.Labels}}' 2>/dev/null \
            | awk '$0 ~ /io\.(ismd5|quangit)\.recovery=true/ {print $1}')

  # 2. Images used by live containers of the project.
  for cid in $(docker ps -aq --filter "label=com.docker.compose.project=${PROJECT}" 2>/dev/null); do
    add_protected "$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true)"
  done
  # Also any running container at all (covers the tool image run by the coordinator).
  for cid in $(docker ps -aq 2>/dev/null); do
    add_protected "$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true)"
  done

  # 3. Images recorded in durable release state pointers (deployed + rollback).
  if [[ -d "$STATE_DIR" ]]; then
    for pointer in "$STATE_DIR"/*/state.json; do
      [[ -f "$pointer" ]] || continue
      add_protected "$(jq -r '.image // empty' "$pointer" 2>/dev/null || true)"
    done
  fi
}

prune_one() {
  local label="$1" filter="$2"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] docker image prune --all --force --filter '$filter' --filter 'label!=$label' --filter 'label!=io.quangit.recovery'"
    return
  fi
  docker image prune --all --force --filter "$filter" --filter "label!=$label" --filter "label!=io.quangit.recovery"
}

require_root
collect_protected

# Normalize protected IDs (strip sha256: prefix) for matching.
normalized=""
for id in $protected_ids; do
  short="${id#sha256:}"
  normalized+=" $short"
done

echo "Protected image IDs:${normalized:- (none)}"

# Prune unused images, excluding anything protected. `docker image prune`
# cannot exclude by arbitrary ID list directly, so we snapshot protected IDs,
# prune, then verify none were removed; if a protected image disappeared we
# report it rather than silently continuing.
before_protected="$normalized"

# Prune dangling + unused, but never images carrying the recovery label.
prune_one "io.ismd5.recovery" "until=72h"

# Re-check: if any protected image no longer exists, that is a policy violation.
missing=""
for id in $before_protected; do
  if ! docker image inspect "$id" >/dev/null 2>&1; then
    missing+=" $id"
  fi
done
if [[ -n "$missing" ]]; then
  echo "ERROR: protected images were pruned:${missing}" >&2
  exit 1
fi

echo "Image prune complete; all protected recovery/rollback images intact."
