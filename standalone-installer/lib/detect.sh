#!/usr/bin/env bash
# Inspection utilities; deliberately no writes, privilege escalation or execution of downloaded content.

validate_domain() {
  local name=$1 label
  [[ ${#name} -le 253 && $name == *.* && $name =~ ^[a-z0-9.-]+$ ]] || return 1
  [[ $name != *..* && $name != .* && $name != *. ]] || return 1
  local -a labels
  IFS='.' read -r -a labels <<< "$name"
  (( ${#labels[@]} >= 2 )) || return 1
  for label in "${labels[@]}"; do
    [[ ${#label} -ge 1 && ${#label} -le 63 && $label =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] || return 1
  done
  [[ ${labels[-1]} =~ ^[a-z]{2,63}$ ]]
}

init_detection() {
  DETECT_ROOT=/
  TEST_MODE=false
  if [[ ${ISMD5_INSTALLER_TESTING:-} == 1 ]]; then
    [[ -n ${ISMD5_INSTALLER_TEST_ROOT:-} && -d ${ISMD5_INSTALLER_TEST_ROOT:-} ]] || {
      echo 'ERROR: Test fixture root is missing' >&2; exit 2;
    }
    DETECT_ROOT="$(cd -- "$ISMD5_INSTALLER_TEST_ROOT" && pwd -P)"
    [[ $DETECT_ROOT != / ]] || { echo 'ERROR: Test root cannot be /' >&2; exit 2; }
    TEST_MODE=true
  elif [[ -n ${ISMD5_INSTALLER_TEST_ROOT:-} ]]; then
    echo 'ERROR: Fixture root is test-only' >&2
    exit 2
  fi
  OS_ID=unknown OS_VERSION=unknown ARCH=unknown AAPANEL=false
  NGINX_KIND=none HTTP_SERVER=none
  PORT_SOURCE=unknown PORT_LISTENERS='' PORT_STATUS=unknown
  APP_PORT=none DOMAIN_CONFLICT=false EXISTING_INSTALL=false
  MEM_AVAILABLE_KB=0 DISK_AVAILABLE_KB=0
  DOCKER_STATUS=unknown DOCKER_AUDIT_OK=true NGINX_CONFIG_AUDIT_OK=true
  FLEET_DETECTED=false
  OS_SUPPORTED=false OS_FAMILY=unknown OS_PACKAGE_MANAGER=none OS_DOCKER_REPO=none OS_CODENAME=none
  SELINUX_MODE=unknown DOCKER_COMPOSE_STATUS=not-installed
}

host_path() {
  local path="${1#/}"
  if [[ $DETECT_ROOT == / ]]; then printf '/%s\n' "$path"; else printf '%s/%s\n' "$DETECT_ROOT" "$path"; fi
}

read_os_value() {
  local file=$1 key=$2 line
  [[ -f $file ]] || return 0
  line="$(grep -m1 -E "^${key}=" "$file" 2>/dev/null || true)"
  line="${line#*=}"
  line="${line#\"}"; line="${line%\"}"
  printf '%s' "$line"
}

inspect_ports() {
  PORT_SOURCE=missing
  PORT_LISTENERS=''
  if [[ $TEST_MODE == true ]]; then
    local fixture
    fixture="$(host_path /tmp/ismd5-installer-fixture/sockets)"
    if [[ -f $fixture ]]; then
      PORT_LISTENERS="$(cat -- "$fixture")"
      PORT_SOURCE=fixture
    fi
  elif command -v ss >/dev/null 2>&1; then
    if PORT_LISTENERS="$(ss -H -ltnp 2>/dev/null)"; then PORT_SOURCE=ss; fi
  fi
  if [[ $PORT_SOURCE != missing ]]; then PORT_STATUS=available; fi
}

# Inspect only LISTEN lines. ss output contains an address token ending in :PORT.
port_in_use() {
  local port=$1
  [[ $PORT_SOURCE != missing ]] || return 1
  awk -v port="$port" '
    { for (i=1;i<=NF;i++) if ($i ~ (":" port "$")) found=1 }
    END {exit !found}
  ' <<< "$PORT_LISTENERS"
}

port_owner() {
  local port=$1
  if [[ $PORT_SOURCE == missing ]]; then printf 'unknown'; return; fi
  local matches
  matches="$(awk -v port="$port" '{ for(i=1;i<=NF;i++) if($i ~ (":" port "$")) print $0 }' <<< "$PORT_LISTENERS")"
  if [[ -z $matches ]]; then printf 'none'
  elif grep -Eiq '(apache2|httpd|lshttpd|openlitespeed)' <<< "$matches"; then printf 'apache'
  elif grep -Eiq 'nginx' <<< "$matches"; then printf 'nginx'
  else printf 'unknown'; fi
}

nginx_domain_exists() {
  local domain=$1 dir file
  # Read-only conservative check; a possible match blocks installation pending review.
  for dir in /www/server/panel/vhost/nginx /etc/nginx/conf.d /etc/nginx/sites-enabled /etc/nginx/sites-available; do
    dir="$(host_path "$dir")"
    [[ -d $dir ]] || continue
    [[ -r $dir && -x $dir ]] || { NGINX_CONFIG_AUDIT_OK=false; continue; }
    while IFS= read -r -d '' file; do
      [[ -r $file ]] || { NGINX_CONFIG_AUDIT_OK=false; continue; }
      if grep -Fq -- "$domain" "$file" 2>/dev/null; then return 0; fi
    done < <(find -L "$dir" -maxdepth 3 -type f -name '*.conf' -print0 2>/dev/null)
  done
  return 1
}

inspect_host() {
  local domain=$1 os_file arch_file mem_file disk_file port
  os_file="$(host_path /etc/os-release)"
  OS_ID="$(read_os_value "$os_file" ID)"
  OS_VERSION="$(read_os_value "$os_file" VERSION_ID)"
  [[ -n $OS_ID ]] || OS_ID=unknown
  [[ -n $OS_VERSION ]] || OS_VERSION=unknown
  resolve_os_profile
  detect_selinux
  if [[ $TEST_MODE == true ]]; then
    arch_file="$(host_path /tmp/ismd5-installer-fixture/arch)"
    ARCH="$(cat "$arch_file" 2>/dev/null || printf unknown)"
  else
    ARCH="$(uname -m)"
  fi
  [[ -d $(host_path /www/server/panel) ]] && AAPANEL=true
  if [[ -x $(host_path /www/server/nginx/sbin/nginx) ]]; then
    NGINX_KIND=aapanel
  elif [[ -x $(host_path /usr/sbin/nginx) ]]; then
    NGINX_KIND=system
  fi
  if [[ -x $(host_path /www/server/apache/bin/httpd) || -x $(host_path /usr/sbin/apache2) || -x $(host_path /usr/sbin/httpd) || -x $(host_path /usr/local/lsws/bin/lshttpd) ]]; then
    HTTP_SERVER=alternative
  fi
  if [[ $TEST_MODE == true ]]; then
    DOCKER_STATUS=not-installed
  elif command -v docker >/dev/null 2>&1; then
    DOCKER_STATUS=installed
    if docker compose version >/dev/null 2>&1; then DOCKER_COMPOSE_STATUS=installed; fi
  else
    DOCKER_STATUS=not-installed
  fi
  if [[ $TEST_MODE == true ]]; then
    if [[ -f $(host_path /tmp/ismd5-installer-fixture/docker-present) ]]; then DOCKER_STATUS=installed; fi
    if [[ -f $(host_path /tmp/ismd5-installer-fixture/compose-present) ]]; then DOCKER_COMPOSE_STATUS=installed; fi
  fi
  inspect_ports
  if nginx_domain_exists "$domain"; then DOMAIN_CONFLICT=true; fi
  for dir in /etc/{ismd5,quangit}/standalone.json /srv/quangit-standalone /{opt,var/lib}/{ismd5,quangit}-standalone /www/wwwroot/quangit.pro; do
    if [[ -e $(host_path "$dir") ]]; then EXISTING_INSTALL=true; break; fi
  done
  if [[ $TEST_MODE == true ]]; then
    if [[ -f $(host_path /tmp/ismd5-installer-fixture/existing-docker) ]]; then EXISTING_INSTALL=true; fi
    if [[ -f $(host_path /tmp/ismd5-installer-fixture/existing-fleet) ]]; then FLEET_DETECTED=true; fi
  elif [[ $DOCKER_STATUS == installed ]]; then
    local names brand
    for brand in ismd5 quangit; do
      if names="$(docker ps -a --filter "label=com.docker.compose.project=$brand-standalone" --format '{{.Names}}' 2>/dev/null)"; then
        [[ -z $names ]] || EXISTING_INSTALL=true
      else
        DOCKER_AUDIT_OK=false
      fi
      # Never adopt an exited managed container from either Fleet generation.
      if names="$(docker ps -a --filter "label=$brand.fleet.managed=true" --format '{{.Names}}' 2>/dev/null)"; then
        [[ -z $names ]] || FLEET_DETECTED=true
      else
        DOCKER_AUDIT_OK=false
      fi
    done
  fi
  # Inspect unit names only; never start, stop, reset or reload Fleet services.
  local unit
  for unit in "$(host_path /etc/systemd/system/ismd5-fleet-)"*.service "$(host_path /etc/systemd/system/quangit-fleet-)"*.service; do
    if [[ -e $unit || -L $unit ]]; then FLEET_DETECTED=true; break; fi
  done
  mem_file="$(host_path /proc/meminfo)"
  MEM_AVAILABLE_KB="$(awk '/^MemAvailable:/ {print $2;exit}' "$mem_file" 2>/dev/null || true)"
  [[ $MEM_AVAILABLE_KB =~ ^[0-9]+$ ]] || MEM_AVAILABLE_KB=0
  if [[ $TEST_MODE == true ]]; then
    disk_file="$(host_path /tmp/ismd5-installer-fixture/disk-kb)"
    DISK_AVAILABLE_KB="$(cat "$disk_file" 2>/dev/null || printf 0)"
  else
    DISK_AVAILABLE_KB="$(df -Pk / 2>/dev/null | awk 'NR==2 {print $4}' || true)"
  fi
  [[ $DISK_AVAILABLE_KB =~ ^[0-9]+$ ]] || DISK_AVAILABLE_KB=0
  if [[ $PORT_SOURCE != missing ]]; then
    for port in $(seq 39080 39099); do
      if ! port_in_use "$port"; then APP_PORT=$port; break; fi
    done
  fi
}