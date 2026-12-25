#!/usr/bin/env bash
# Application public HTTPS entry point. Never execute an unverified download.
set -Eeuo pipefail
umask 077

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  cat <<'HELP'
Application Standalone — HTTPS installer
Usage: bash install.sh [--check | --check-update | --enroll-updates | --dry-run] [--domain app.example.com]
                       [--profile standalone|full-services] [--expected-commit SHA]

No manual source checkout or ZIP extraction is required.
--check verifies the signed release without installing.
--check-update compares the signed release with an existing healthy installation; requires --domain.
--enroll-updates enables automatic signed app updates for an existing healthy installation; requires --domain.
--expected-commit pins that check or dry run to an independently approved Git SHA.
--profile full-services prints a review-only plan with --dry-run, --domain and --expected-commit.
Use --offline-bundle FILE with the companion client.py for locally supplied packages.
Default installation asks for domain and y/n confirmation,
then prepares Docker, starts the app and configures HTTPS.
Create the first administrator in the browser at /setup.
Online installations and updates use GitHub. --distribution-host auto also selects GitHub.
An unavailable/unverified release stops before host-service changes.
Readiness, migrations, resource ownership and existing-site checks remain required.
HELP
  exit 0
fi
for dependency in python3 openssl; do
  command -v "$dependency" >/dev/null 2>&1 || {
    printf 'ERROR: Required command missing: %s\n' "$dependency" >&2
    exit 3
  }
done

work=$(mktemp -d /tmp/ismd5-bootstrap.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
client="$work/online_install.py"
channel_repository=''
distribution_host='github'
arguments=("$@")
offline=false
for ((i=0; i<${#arguments[@]}; i++)); do
  if [[ ${arguments[i]} == --offline-bundle || ${arguments[i]} == --offline-bundle=* ]]; then
    offline=true
  elif [[ ${arguments[i]} == --distribution-host ]]; then
    i=$((i+1))
    if ((i>=${#arguments[@]})); then echo 'ERROR: Missing distribution hostname.' >&2; exit 3; fi
    distribution_host=${arguments[i]}
  elif [[ ${arguments[i]} == --distribution-host=* ]]; then
    distribution_host=${arguments[i]#*=}
  fi
done
case "$distribution_host" in
  github|auto) ;;
  *) echo 'ERROR: Unapproved distribution hostname.' >&2; exit 3 ;;
esac
client_sha256='bcf16a59e0b3da471aa06dfd339b5027d541afb948cb07f9a50fbc3fce9881ca'
run_client() {
  local actual_sha256
  actual_sha256=$(python3 -I -c 'import hashlib,sys;print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$client")
  if [[ $actual_sha256 != "$client_sha256" ]]; then
    echo 'ERROR: Installer client checksum mismatch; nothing was executed.' >&2
    exit 3
  fi
  python3 -I "$client" "$@"
}
if [[ $offline == true ]]; then
  cp -- "$(dirname -- "${BASH_SOURCE[0]}")/client.py" "$client"
  run_client "$@"
  exit
fi
repository=${channel_repository:-${GITHUB_REPOSITORY:-}}
if [[ ! $repository =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}$ || $repository == *..* || $repository == */. ]]; then
  echo 'ERROR: Missing verified GitHub channel configuration.' >&2
  exit 3
fi
client_url="https://raw.githubusercontent.com/$repository/gh-pages/ismd5-installer/client.py"
if command -v curl >/dev/null 2>&1; then
  curl --fail --silent --show-error --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 90 \
    --max-filesize 1048576 --output "$client" -- "$client_url" || exit 3
elif command -v wget >/dev/null 2>&1; then
  (ulimit -f 2048; wget --https-only --max-redirect=0 --timeout=30 --tries=1 \
    --quiet --output-document="$client" -- "$client_url") || exit 3
else
  echo 'ERROR: curl or wget is required.' >&2
  exit 3
fi
run_client "$@"
