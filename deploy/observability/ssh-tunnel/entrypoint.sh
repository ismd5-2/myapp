#!/bin/sh
set -eu
umask 077

if [ -z "${TELEMETRY_SSH_HOST:-}" ] || [ -z "${TELEMETRY_SSH_USER:-}" ] ||
   [ -z "${TELEMETRY_SSH_KEY_B64:-}" ] || [ -z "${TELEMETRY_SSH_KNOWN_HOSTS_B64:-}" ]; then
  echo "Telemetry SSH host, user, key and pinned host key are required" >&2
  exit 1
fi

keydir=/run/telemetry
mkdir -p "$keydir"
printf '%s' "$TELEMETRY_SSH_KEY_B64" | base64 -d > "$keydir/id_ed25519"
printf '%s' "$TELEMETRY_SSH_KNOWN_HOSTS_B64" | base64 -d > "$keydir/known_hosts"
chmod 600 "$keydir/id_ed25519" "$keydir/known_hosts"

exec ssh -N -T \
  -i "$keydir/id_ed25519" \
  -o BatchMode=yes \
  -o ExitOnForwardFailure=yes \
  -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$keydir/known_hosts" \
  -o ServerAliveInterval=30 \
  -o ServerAliveCountMax=3 \
  -o ConnectTimeout=10 \
  -o TCPKeepAlive=yes \
  -L 0.0.0.0:4318:127.0.0.1:4318 \
  -L 0.0.0.0:3200:127.0.0.1:3200 \
  -p "${TELEMETRY_SSH_PORT:-22}" \
  "${TELEMETRY_SSH_USER}@${TELEMETRY_SSH_HOST}"
