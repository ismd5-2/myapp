#!/usr/bin/env bash
# Approved standalone Docker host profiles. Exact distribution IDs; never trust ID_LIKE aliases.
# Matching an OS is a prerequisite, not evidence that Mongo/Redis/aaPanel passed real acceptance.
resolve_os_profile() {
  OS_SUPPORTED=false OS_FAMILY=unknown OS_PACKAGE_MANAGER=none
  OS_DOCKER_REPO=none OS_CODENAME=none
  case "$OS_ID:$OS_VERSION" in
    ubuntu:22.04) OS_FAMILY=debian OS_PACKAGE_MANAGER=apt OS_DOCKER_REPO=ubuntu OS_CODENAME=jammy ;;
    ubuntu:24.04) OS_FAMILY=debian OS_PACKAGE_MANAGER=apt OS_DOCKER_REPO=ubuntu OS_CODENAME=noble ;;
    ubuntu:26.04) OS_FAMILY=debian OS_PACKAGE_MANAGER=apt OS_DOCKER_REPO=ubuntu OS_CODENAME=resolute ;;
    debian:12) OS_FAMILY=debian OS_PACKAGE_MANAGER=apt OS_DOCKER_REPO=debian OS_CODENAME=bookworm ;;
    debian:13) OS_FAMILY=debian OS_PACKAGE_MANAGER=apt OS_DOCKER_REPO=debian OS_CODENAME=trixie ;;
    almalinux:9|almalinux:9.*)
      if [[ $OS_VERSION =~ ^9([.][0-9]+)?$ ]]; then
        OS_FAMILY=rhel OS_PACKAGE_MANAGER=dnf OS_DOCKER_REPO=centos OS_CODENAME=el9
      fi ;;
  esac
  [[ $OS_PACKAGE_MANAGER == none ]] || OS_SUPPORTED=true
}

detect_selinux() {
  SELINUX_MODE=unknown
  if [[ $TEST_MODE == true ]]; then
    local fixture
    fixture="$(host_path /tmp/quangit-installer-fixture/selinux)"
    if [[ -f $fixture ]]; then
      SELINUX_MODE="$(cat -- "$fixture")"
    elif [[ $OS_ID == almalinux ]]; then
      SELINUX_MODE=Enforcing
    else
      SELINUX_MODE=not-installed
    fi
  elif command -v getenforce >/dev/null 2>&1; then
    SELINUX_MODE="$(getenforce 2>/dev/null || printf unknown)"
  elif [[ $OS_ID != almalinux ]]; then
    SELINUX_MODE=not-installed
  fi
  case "$SELINUX_MODE" in
    Enforcing|Permissive|Disabled|not-installed|unknown) ;;
    *) SELINUX_MODE=unknown ;;
  esac
}