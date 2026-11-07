#!/usr/bin/env bash
# E3B4B/2A: source-built/registry deployment mutual-exclusion guard.
# Read-only. A separate reviewed, root-owned controller installs the marker.
set -Eeuo pipefail
set +x
umask 077
die() { printf 'GHCR mode interlock BLOCKED: %s\n' "$*" >&2; exit 1; }
usage() {
  echo "Usage: ghcr-production-mode-guard.sh --source | --ghcr <40hex-sha> sha256:<64hex>" >&2
  exit 2
}
mode="${1:-}"
if [[ "$mode" == --source && "$#" == 1 ]]; then
  expected_sha=""
  expected_digest=""
elif [[ "$mode" == --ghcr && "$#" == 3 ]]; then
  expected_sha="$2"
  expected_digest="$3"
  [[ "$expected_sha" =~ ^[0-9a-f]{40}$ &&
     "$expected_digest" =~ ^sha256:[0-9a-f]{64}$ ]] || usage
else
  usage
fi

state="/www/server/app-update/ghcr-production-mode.json"
# Deliberately NO path override from environment or CLI.
# Unit tests use a disposable COPY replacing the fixed path.
if [[ ! -e "$state" && ! -L "$state" ]]; then
  [[ "$mode" == --source ]] || die "ghcr_mode_not_activated"
  echo "GHCR mode interlock PASS: source-built mode; no activation marker"
  exit 0
fi
[[ -f "$state" && ! -L "$state" ]] || die "marker_not_a_regular_file"
[[ -r "$state" ]] || die "marker_not_readable"
meta="$(stat -c '%u:%a:%h' -- "$state" 2>/dev/null)" || die "marker_stat_failed"
[[ "$meta" == "0:600:1" || "$meta" == "0:400:1" ]] ||
  die "marker_ownership_or_permissions_invalid"
[[ "$(stat -c '%s' -- "$state")" -ge 2 &&
   "$(stat -c '%s' -- "$state")" -le 2048 ]] ||
  die "marker_size_invalid"
command -v php >/dev/null || die "php_unavailable"
# Never print marker content or secret-bearing host data.
php -r '
  $path=$argv[1]; $mode=$argv[2]; $sha=$argv[3]; $digest=$argv[4];
  try { $v=json_decode((string)file_get_contents($path),true,16,JSON_THROW_ON_ERROR); }
  catch(Throwable $e) { exit(33); }
  if(!is_array($v) || ($v["schema_version"]??null)!==1 ||
     ($v["mode"]??null)!=="ghcr" || !is_string($v["sha"]??null) ||
     !preg_match("/^[a-f0-9]{40}$/D",$v["sha"]) ||
     !is_string($v["digest"]??null) ||
     !preg_match("/^sha256:[a-f0-9]{64}$/D",$v["digest"]) ||
     ($v["activation_complete"]??null)!==true) exit(34);
  if($mode!=="--ghcr" || $v["sha"]!==$sha || $v["digest"]!==$digest) exit(35);
' "$state" "$mode" "$expected_sha" "$expected_digest" ||
  die "source_mode_forbidden_or_marker_invalid"
echo "GHCR mode interlock PASS: matching immutable GHCR release"
