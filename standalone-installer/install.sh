#!/usr/bin/env bash
# Standalone Installer Phase 1: read-only discovery and dry-run. No host mutations.
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=lib/os-profile.sh
source "$SCRIPT_DIR/lib/os-profile.sh"
# shellcheck source=lib/detect.sh
source "$SCRIPT_DIR/lib/detect.sh"
# shellcheck source=lib/preflight.sh
source "$SCRIPT_DIR/lib/preflight.sh"
# shellcheck source=lib/ui.sh
source "$SCRIPT_DIR/lib/ui.sh"

usage() {
  cat <<'HELP'
Application Standalone Installer — Phase 1 (read-only)
Usage: bash standalone-installer/install.sh [--dry-run] [--mode docker] [--domain DOMAIN]
                                          [--non-interactive] [--json] [--help]

  --dry-run          Inspect local host and print a proposed standalone installation plan
  --mode docker      Only Docker Compose is supported in this phase
  --domain DOMAIN    Intended new Application domain (must not exist in Nginx configs)
  --non-interactive  Never prompt; requires --dry-run and --domain
  --json             Emit machine-readable JSON report (requires --dry-run and --domain)
  --help             Show help

No installation, package changes, firewall changes or Nginx writes are implemented.
Neither VPS Fleet/Load Balance nor production deploy.sh is invoked.
HELP
}

mode=docker
domain=''
dry_run=false
non_interactive=false
json=false
while (($#)); do
  case "$1" in
    --dry-run) dry_run=true; shift ;;
    --mode) (($# >= 2)) || { echo 'ERROR: --mode requires a value' >&2; exit 2; }; mode="$2"; shift 2 ;;
    --domain) (($# >= 2)) || { echo 'ERROR: --domain requires a value' >&2; exit 2; }; domain="$2"; shift 2 ;;
    --non-interactive) non_interactive=true; shift ;;
    --json) json=true; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "ERROR: Unsupported option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ $mode != docker ]]; then
  echo 'ERROR: Phase 1 supports Docker Compose only. Native installer is not implemented.' >&2
  exit 2
fi
if [[ $non_interactive != true && $json != true && -t 0 && -t 1 ]]; then
  show_intro
  printf 'Select deployment mode [1 = Docker, 2 = Native unavailable] (default 1): '
  IFS= read -r selection || exit 2
  case "$selection" in
    ''|1) ;;
    2) echo 'ERROR: Native mode is not part of Phase 1.' >&2; exit 2 ;;
    *) echo 'ERROR: Invalid selection.' >&2; exit 2 ;;
  esac
  if [[ -z $domain ]]; then
    printf 'Application domain (new, e.g. app.example.com): '
    IFS= read -r domain || exit 2
  fi
  dry_run=true
fi
if [[ $dry_run != true ]]; then
  echo 'ERROR: Phase 1 is read-only. Use --dry-run; installation is not enabled.' >&2
  exit 2
fi
if [[ -z $domain ]]; then
  echo 'ERROR: --domain is required (or run interactively in a terminal).' >&2
  exit 2
fi
if ! validate_domain "$domain"; then
  echo 'ERROR: Invalid domain. Supply a lowercase FQDN, e.g. app.example.com.' >&2
  exit 2
fi

init_detection
inspect_host "$domain"
run_preflight
if [[ $json == true ]]; then
  print_json_report
else
  print_plan
fi
(( ${#BLOCKERS[@]} == 0 )) || exit 3