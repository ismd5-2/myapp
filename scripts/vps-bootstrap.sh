#!/bin/sh
set -eu
umask 077
task_dir="${1:-}"
case "$task_dir" in /tmp/ismd5-enroll.*) ;; *) exit 2 ;; esac
[ -f "$task_dir/input.json" ] && [ -f "$task_dir/agent.php" ] && [ -f "$task_dir/common.php" ]
[ "$(id -u)" -eq 0 ] || exit 3
component=preflight
on_exit() {
  status=$?
  if [ "$status" -ne 0 ]; then
    printf '{"event":"installing","component":"%s","message":"installation_failed_exit_%s"}\n' "$component" "$status"
    if [ -f "$task_dir/package.log" ]; then tail -n 12 "$task_dir/package.log" >&2; fi
    printf '{"error":{"code":"bootstrap_%s_failed"}}\n' "$component"
  fi
}
trap on_exit EXIT
expected_machine=$(sed -n 's/.*"expectedMachineId":"\([a-f0-9]\{64\}\)".*/\1/p' "$task_dir/input.json")
actual_machine=$(tr -d '\r\n' < /etc/machine-id | sha256sum | cut -d ' ' -f 1)
[ -n "$expected_machine" ] && [ "$expected_machine" = "$actual_machine" ] || { printf '{"error":{"code":"host_identity_changed"}}\n'; trap - EXIT; exit 4; }
if [ -f /www/server/app-update/vps-node.json ]; then
  incoming_node=$(sed -n 's/.*"nodeId":"\([a-f0-9]\{24\}\)".*/\1/p' "$task_dir/input.json")
  existing_node=$(php -r '$x=json_decode(file_get_contents("/www/server/app-update/vps-node.json"),true);echo $x["nodeId"] ?? "";' 2>/dev/null || true)
  [ -n "$incoming_node" ] && [ "$existing_node" = "$incoming_node" ] || { printf '{"error":{"code":"host_already_enrolled"}}\n'; trap - EXIT; exit 4; }
fi
if ss -H -ltn | awk '{print $4}' | grep -E ':39080$' >/dev/null; then
  [ -f /www/server/app-update/vps-node.json ] || { printf '{"error":{"code":"app_port_in_use"}}\n'; trap - EXIT; exit 4; }
fi
available_memory=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)
[ "$available_memory" -ge 524288 ] || { printf '{"error":{"code":"insufficient_memory"}}\n'; trap - EXIT; exit 4; }

. /etc/os-release
case "${ID:-}:${VERSION_ID:-}" in
  ubuntu:22.04|ubuntu:24.04|debian:12|debian:13) family=debian ;;
  almalinux:9*|rocky:9*|centos:9*|rhel:9*) family=rhel ;;
  *) printf '{"error":{"code":"unsupported_os"}}\n'; trap - EXIT; exit 4 ;;
esac
case "$(uname -m)" in x86_64) ;; *) printf '{"error":{"code":"unsupported_architecture"}}\n'; trap - EXIT; exit 4 ;; esac
available_kb=$(df -Pk / | awk 'NR==2 {print $4}')
[ "$available_kb" -ge 4194304 ] || { printf '{"error":{"code":"insufficient_disk"}}\n'; trap - EXIT; exit 5; }
component=dependencies
printf '{"event":"installing","component":"host_dependencies"}\n'
if [ "$family" = debian ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update > "$task_dir/package.log" 2>&1
  apt-get install -y --no-install-recommends ca-certificates curl gnupg git php-cli openssh-client nfs-common >> "$task_dir/package.log" 2>&1
else
  dnf -y install ca-certificates curl git php-cli openssh-clients nfs-utils > "$task_dir/package.log" 2>&1
fi
if ! command -v docker >/dev/null 2>&1; then
  component=docker
  printf '{"event":"installing","component":"docker"}\n'
  if [ "$family" = debian ]; then
    install -d -m 0755 /etc/apt/keyrings
    curl --fail --silent --show-error --location "https://download.docker.com/linux/$ID/gpg" -o "$task_dir/docker.asc"
    gpg --show-keys --with-colons "$task_dir/docker.asc" | awk -F: '$1=="fpr" {print $10}' | grep -Fx '9DC858229FC7DD38854AE2D88D81803C0EBFCD88' >/dev/null
    install -m 0644 "$task_dir/docker.asc" /etc/apt/keyrings/ismd5-docker.asc
    printf 'deb [arch=amd64 signed-by=/etc/apt/keyrings/ismd5-docker.asc] https://download.docker.com/linux/%s %s stable\n' "$ID" "$VERSION_CODENAME" > /etc/apt/sources.list.d/ismd5-docker.list
    apt-get update >> "$task_dir/package.log" 2>&1
    apt-get install -y --no-install-recommends docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >> "$task_dir/package.log" 2>&1
  else
    cat > /etc/yum.repos.d/ismd5-docker.repo <<'REPO'
[ismd5-docker]
name=ISMD5 Docker CE stable
baseurl=https://download.docker.com/linux/centos/9/$basearch/stable
enabled=1
gpgcheck=1
gpgkey=https://download.docker.com/linux/centos/gpg
REPO
    dnf -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >> "$task_dir/package.log" 2>&1
  fi
fi
component=managed_access
systemctl enable --now docker
docker info >/dev/null
docker compose version >/dev/null
state_root=/var/lib/ismd5-fleet
if [ -d /var/lib/quangit-fleet ]; then
  [ ! -e "$state_root" ] || exit 2
  state_root=/var/lib/quangit-fleet
fi
[ ! -L "$state_root" ] || exit 2
install -d -m 0700 /www/server/app-update "$state_root"
install -m 0600 "$task_dir/common.php" /www/server/app-update/vps-host-common.php
install -m 0600 "$task_dir/agent.php" /www/server/app-update/vps-node-agent.php
php /www/server/app-update/vps-node-agent.php enroll < "$task_dir/input.json"
