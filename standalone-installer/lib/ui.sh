#!/usr/bin/env bash
# Output only. Do not acquire locks, write state, call sudo or change host services.
show_intro() {
  printf '\n\033[1;36mApplication Standalone Installer · Phase 1\033[0m\n'
  printf '%s\n' '──────────────────────────────────────────'
  printf '[1] Docker Compose (read-only plan)   [2] Native (not available)\n'
  printf '%s\n' 'Docker Compose selected; no installation will take place.'
}

print_plan() {
  local item
  printf '\n=== QUANGIT STANDALONE · DRY RUN ONLY ===\n'
  if ((${#BLOCKERS[@]})); then printf 'Result: BLOCKED\n'; else printf 'Result: PASS\n'; fi
  printf 'Mode: Docker Compose | Domain: %s\n' "$domain"
  printf 'Host: %s %s / %s | aaPanel: %s | Nginx: %s\n' "$OS_ID" "$OS_VERSION" "$ARCH" "$AAPANEL" "$NGINX_KIND"
  printf 'Docker: %s | Compose: %s | Installer package manager: %s\n' "$DOCKER_STATUS" "$DOCKER_COMPOSE_STATUS" "$OS_PACKAGE_MANAGER"
  printf 'SELinux: %s | Proposed app binding: 127.0.0.1:%s\n' "$SELINUX_MODE" "$APP_PORT"
  printf 'Available memory: %s KiB | Free root disk: %s KiB\n' "$MEM_AVAILABLE_KB" "$DISK_AVAILABLE_KB"
  printf 'Existing Application: %s | Fleet resources: %s | Domain conflict: %s\n' "$EXISTING_INSTALL" "$FLEET_DETECTED" "$DOMAIN_CONFLICT"
  if ((${#BLOCKERS[@]})); then
    printf '\nBLOCKED (%d):\n' "${#BLOCKERS[@]}"
    for item in "${BLOCKERS[@]}"; do printf '  [BLOCK] %s\n' "$item"; done
  else
    printf '\n[PREFLIGHT PASS] No blocking conflicts found in the inspected scope.\n'
  fi
  if ((${#WARNINGS[@]})); then
    printf '\nWarnings:\n'
    for item in "${WARNINGS[@]}"; do printf '  [WARN] %s\n' "$item"; done
  fi
  printf '\nProposed future actions (NOT EXECUTED):\n'
  for item in "${ACTIONS[@]}"; do printf '  - %s\n' "$item"; done
  printf '\nNO FILES WRITTEN. NO PACKAGES, SERVICES, FIREWALL, DOCKER OR NGINX CHANGED.\n'
}

json_quote() {
  local string=$1
  string=${string//\\/\\\\}
  string=${string//\"/\\\"}
  string=${string//$'\n'/\\n}
  string=${string//$'\r'/\\r}
  string=${string//$'\t'/\\t}
  printf '"%s"' "$string"
}

json_array() {
  local item sep=''
  printf '['
  for item in "$@"; do
    printf '%s' "$sep"
    json_quote "$item"
    sep=','
  done
  printf ']'
}

print_json_report() {
  local status=pass
  ((${#BLOCKERS[@]} == 0)) || status=blocked
  printf '{"schemaVersion":1,"phase":"read-only","status":'
  json_quote "$status"
  printf ',"mode":"docker","domain":'; json_quote "$domain"
  printf ',"host":{"os":'; json_quote "$OS_ID"
  printf ',"version":'; json_quote "$OS_VERSION"
  printf ',"arch":'; json_quote "$ARCH"
  printf ',"aaPanel":%s,"nginx":' "$AAPANEL"; json_quote "$NGINX_KIND"
  printf ',"docker":'; json_quote "$DOCKER_STATUS"
  printf ',"compose":'; json_quote "$DOCKER_COMPOSE_STATUS"
  printf ',"packageManager":'; json_quote "$OS_PACKAGE_MANAGER"
  printf ',"dockerRepo":'; json_quote "$OS_DOCKER_REPO"
  printf ',"codename":'; json_quote "$OS_CODENAME"
  printf ',"selinux":'; json_quote "$SELINUX_MODE"
  printf ',"osSupported":%s' "$OS_SUPPORTED"
  printf ',"appPort":'; json_quote "$APP_PORT"
  printf ',"memoryAvailableKiB":%s,"diskAvailableKiB":%s}' "$MEM_AVAILABLE_KB" "$DISK_AVAILABLE_KB"
  printf ',"existingInstallation":%s,"fleetResourcesDetected":%s,"domainConflict":%s' "$EXISTING_INSTALL" "$FLEET_DETECTED" "$DOMAIN_CONFLICT"
  printf ',"blockers":'; json_array "${BLOCKERS[@]}"
  printf ',"warnings":'; json_array "${WARNINGS[@]}"
  printf ',"proposedActions":'; json_array "${ACTIONS[@]}"
  printf ',"changesApplied":false}\n'
}