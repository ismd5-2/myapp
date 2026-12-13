#!/usr/bin/env bash
set -euo pipefail
umask 022

if [[ $# -ne 2 || ! $1 =~ ^[a-f0-9]{40}$ ]]; then
  echo 'Usage: bash scripts/build-ci-observer-bundle.sh <commit-sha> <new-bundle-directory>' >&2
  exit 2
fi

repo=$(git -C "$(dirname -- "$0")" rev-parse --show-toplevel)
sha=$1
[[ $(git -C "$repo" rev-parse --verify "$sha^{commit}") == "$sha" ]]
dest_parent=$(realpath -e -- "$(dirname -- "$2")")
dest="$dest_parent/$(basename -- "$2")"
if [[ -e "$dest" || -L "$dest" ]]; then
  echo 'Bundle destination already exists' >&2
  exit 2
fi

staged=$(mktemp -d "$dest_parent/.ci-observer-bundle.XXXXXX")
trap 'rm -rf -- "$staged"' EXIT
files=(
  ops/ci-required-suites.json
  ops/systemd/ci-admission/ismd5-ci-event-receiver.service
  ops/systemd/ci-admission/ismd5-ci-event-scheduler.service
  ops/systemd/ci-admission/ismd5-ci-event-scheduler.timer
  ops/systemd/ci-admission/observer/ismd5-ci-event-receiver.service.d/observer.conf
  ops/systemd/ci-admission/observer/ismd5-ci-event-scheduler.service.d/observer.conf
  scripts/ci-admission-event.cjs
  scripts/ci-admission-receiver.cjs
  scripts/ci-admission-receipts.cjs
  scripts/ci-admission-reconcile.cjs
  scripts/ci-admission-scheduler.cjs
  scripts/ci-admission-shadow.cjs
  scripts/ci-contract-scope.js
  scripts/ci-coordinator-export.cjs
  scripts/ci-editor-policy.cjs
  scripts/ci-observer-client.cjs
  scripts/ci-observer-context.cjs
  scripts/setup-ci-observer-ssh.py
  scripts/ci-public-source.cjs
  scripts/ci-repository.cjs
  scripts/ci-required-suites.cjs
  scripts/ci-workflow-scope.js
  scripts/production-app.php
  scripts/production-ci-observer.php
  scripts/production-provision.php
  scripts/production-updates.php
  scripts/verify-release-evidence.php
  services/ciCoordinator.js
  services/githubRepository.js
)
git -C "$repo" archive "$sha" -- "${files[@]}" | tar -x --no-same-owner --no-same-permissions -C "$staged"
printf '%s\n' "$sha" > "$staged/source-sha"
chmod 0600 "$staged/source-sha"
(
  cd "$staged"
  sha256sum "${files[@]}" source-sha > runtime.sha256
  sha256sum --check --strict runtime.sha256
)
chmod 0755 "$staged"
mv -T --no-clobber -- "$staged" "$dest"
[[ ! -d "$staged" ]] || { echo 'Bundle destination was created concurrently' >&2; exit 2; }
printf '%s\n' "$dest"
