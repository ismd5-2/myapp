#!/usr/bin/env bash
# QuangIT public HTTPS entry point. Never execute an unverified download.
set -Eeuo pipefail
umask 077

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  cat <<'HELP'
QuangIT Standalone — HTTPS installer
Usage: bash install.sh [--check | --dry-run] [--domain app.example.com] [--experimental-lab]

No manual source checkout or ZIP extraction is required.
--check verifies the signed release without installing.
Default installation asks for domain, first administrator and local confirmation,
then prepares Docker, starts the app and configures a new HTTPS site.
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

work=$(mktemp -d /tmp/quangit-bootstrap.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
client="$work/online_install.py"
client_url='https://test.quangit.pro/quangit-installer/client.py'
client_sha256='2dca025fe1ba8cab882ae9720078b29b94bc2fa2cf4366c05bf09eb1836da413'
if command -v curl >/dev/null 2>&1; then
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --tlsv1.2 --connect-timeout 15 --max-time 90 --max-filesize 1048576 \
    --output "$client" -- "$client_url" || { echo 'ERROR: HTTPS installer download failed.' >&2; exit 3; }
elif command -v wget >/dev/null 2>&1; then
  (ulimit -f 2048; wget --https-only --max-redirect=0 --timeout=30 --tries=1 \
    --quiet --output-document="$client" -- "$client_url") || {
    echo 'ERROR: HTTPS installer download failed.' >&2; exit 3;
  }
else
  echo 'ERROR: curl or wget is required.' >&2
  exit 3
fi
actual_sha256=$(python3 -I -c 'import hashlib,sys;print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$client")
if [[ $actual_sha256 != "$client_sha256" ]]; then
  echo 'ERROR: Installer client checksum mismatch; nothing was executed.' >&2
  exit 3
fi
python3 -I "$client" "$@"
