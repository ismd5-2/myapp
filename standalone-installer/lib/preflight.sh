#!/usr/bin/env bash
# Explicit blockers fail closed. Suggestions never constitute approval to modify a host.
run_preflight() {
  BLOCKERS=() WARNINGS=() ACTIONS=()
  if [[ $OS_SUPPORTED != true ]]; then
    BLOCKERS+=("Unsupported OS: $OS_ID $OS_VERSION (supported: Ubuntu 22.04/24.04/26.04, Debian 12/13, AlmaLinux 9.x)")
  fi
  if [[ $OS_ID == almalinux && $SELINUX_MODE == unknown ]]; then
    BLOCKERS+=("Cannot determine AlmaLinux SELinux status; refusing unknown security policy")
  fi
  if [[ $SELINUX_MODE == Enforcing ]]; then
    WARNINGS+=("SELinux Enforcing stays enabled; standalone-only mount labels require real Docker acceptance")
  fi
  if [[ $DOCKER_STATUS == installed && $DOCKER_COMPOSE_STATUS != installed ]]; then
    WARNINGS+=("Docker CLI exists but Compose plugin is unavailable; install compatible plugin before lab apply")
  fi
  [[ $ARCH == x86_64 ]] || BLOCKERS+=("Unsupported CPU architecture: $ARCH (supported: x86_64)")
  (( MEM_AVAILABLE_KB >= 524288 )) || BLOCKERS+=("Less than 512 MiB of available RAM, or memory cannot be checked")
  (( DISK_AVAILABLE_KB >= 4194304 )) || BLOCKERS+=("Less than 4 GiB of free root disk, or disk cannot be checked")
  (( MEM_AVAILABLE_KB >= 2097152 )) || WARNINGS+=("Less than 2 GiB of available RAM; app image builds may require more")
  (( DISK_AVAILABLE_KB >= 8388608 )) || WARNINGS+=("Less than 8 GiB of free root disk; allow headroom for images and backups")
  [[ $EXISTING_INSTALL == false ]] || BLOCKERS+=("Existing Application installation or managed resources detected: migration is separate")
  [[ $FLEET_DETECTED == false ]] || BLOCKERS+=("VPS Fleet/Load Balance managed resources detected: Standalone lab installation is blocked; do not alter Fleet")
  [[ $DOCKER_AUDIT_OK == true ]] || BLOCKERS+=("Cannot inventory existing Docker containers: run with appropriate read permissions")
  [[ $NGINX_CONFIG_AUDIT_OK == true ]] || BLOCKERS+=("Cannot inspect all existing Nginx vhost configs: require readable configs")
  [[ $DOMAIN_CONFLICT == false ]] || BLOCKERS+=("Domain already occurs in an Nginx site config: never overwrite a website")
  [[ $PORT_SOURCE != missing ]] || BLOCKERS+=("Cannot inventory listening TCP ports using ss: manual remediation required")
  [[ $APP_PORT != none ]] || BLOCKERS+=("No available Application app port in loopback range 39080-39099")
  if [[ $AAPANEL == true ]]; then
    if [[ $NGINX_KIND != aapanel ]]; then
      BLOCKERS+=("aaPanel found without its Nginx binary: refuse to install competing web server")
    fi
  elif [[ $NGINX_KIND == none && $HTTP_SERVER == alternative ]]; then
    BLOCKERS+=("Apache/OpenLiteSpeed present without Nginx: automatic Nginx integration not supported")
  fi
  local port owner
  for port in 80 443; do
    if port_in_use "$port"; then
      owner="$(port_owner "$port")"
      if [[ $owner == apache ]]; then
        BLOCKERS+=("Port $port is owned by Apache/OpenLiteSpeed, not Nginx")
      elif [[ $owner != nginx ]]; then
        BLOCKERS+=("Port $port is in use but ownership is not verified as Nginx")
      elif [[ $NGINX_KIND == none ]]; then
        BLOCKERS+=("Port $port is in use by Nginx, but its managed binary/configuration was not found")
      fi
    fi
  done
  if [[ $AAPANEL == true ]]; then
    ACTIONS+=("Reuse existing aaPanel Nginx; stage a NEW proxy/site for $domain only after explicit approval")
  elif [[ $NGINX_KIND != none ]]; then
    ACTIONS+=("Integrate with existing Nginx via a new isolated server block after configuration validation")
  else
    ACTIONS+=("Install a dedicated Nginx service on clean host after verifying 80/443 availability")
  fi
  ACTIONS+=("Prepare Docker Engine and Compose using $OS_PACKAGE_MANAGER ($OS_DOCKER_REPO repository); never replace an existing Docker installation")
  ACTIONS+=("Reuse existing Docker only when Compose plugin and daemon checks pass; never prune or restart unrelated containers")
  ACTIONS+=("Create standalone Compose project quangit-standalone, isolated network and named volumes")
  ACTIONS+=("Publish Application app only on 127.0.0.1:${APP_PORT}; MongoDB and Redis remain private")
  ACTIONS+=("Validate exact pinned application release, secrets, HTTPS and backup prerequisites")
  ACTIONS+=("Validate Nginx configuration before reload; never replace existing virtual hosts")
  WARNINGS+=("Port selection is provisional: recheck port ownership immediately before any future install")
  if [[ $DOCKER_STATUS == installed ]]; then WARNINGS+=("Existing Docker installation is shared: never prune or restart unrelated resources"); fi
}