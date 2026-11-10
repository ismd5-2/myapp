#!/usr/bin/env bash
# Application Standalone distribution launcher. It never runs a downloaded installer.
set -Eeuo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

usage() {
  cat <<'EOF'
Application Standalone Launcher v0.2 — verified transport + host dry-run only

Usage:
  bash standalone-installer/launcher.sh --source online --url HTTPS_URL --sha256 ZIP_SHA256 --domain HOST [--verify|--prepare --target DIR]
  bash standalone-installer/launcher.sh --source offline --bundle PATH.zip --domain HOST [--verify|--prepare --target DIR]
  bash standalone-installer/launcher.sh --source developer --repo GITHUB_URL --commit FULL_SHA --domain HOST [--verify|--prepare --target DIR]

--verify (default) verifies the source without keeping files. --prepare stages
verified files in a *new* directory; it never installs packages or services.
This program is not an application installer yet. Native/apply are unavailable.
EOF
}

if (($# == 0)); then
  if [[ ! -t 0 || ! -t 1 ]]; then usage >&2; exit 2; fi
  printf '\nApplication Standalone · Package Source\n'
  printf '[1] Online HTTPS ZIP   [2] Offline ZIP   [3] Developer GitHub\n'
  printf 'Choose source (1-3): '
  IFS= read -r select_source
  case "$select_source" in
    1) source=online ;;
    2) source=offline ;;
    3) source=developer ;;
    *) echo 'Invalid selection.' >&2; exit 2 ;;
  esac
  case "$source" in
    online)
      printf 'HTTPS ZIP URL: '; IFS= read -r url
      printf 'Independently pinned SHA-256: '; IFS= read -r sha
      extra=(--url "$url" --sha256 "$sha") ;;
    offline)
      printf 'Local ZIP path: '; IFS= read -r bundle
      extra=(--bundle "$bundle") ;;
    developer)
      printf 'GitHub repository URL: '; IFS= read -r repo
      printf 'Exact 40-character commit SHA: '; IFS= read -r commit
      extra=(--repo "$repo" --commit "$commit") ;;
  esac
  printf 'New Application domain: '; IFS= read -r domain
  printf 'Stage files to a new directory? [y/N]: '; IFS= read -r answer
  if [[ $answer == y || $answer == Y ]]; then
    printf 'New staging directory (absolute path, not under production paths): '; IFS= read -r target
    extra+=(--prepare --target "$target")
  else
    extra+=(--verify)
  fi
  set -- --source "$source" --domain "$domain" "${extra[@]}"
fi

domain=''
dist_args=()
while (($#)); do
  case "$1" in
    --domain)
      (($# >= 2)) || { echo 'Missing --domain value' >&2; exit 2; }
      domain="$2"; shift 2 ;;
    --source|--url|--sha256|--bundle|--repo|--commit|--target)
      (($# >= 2)) || { echo "Missing value for $1" >&2; exit 2; }
      dist_args+=("$1" "$2"); shift 2 ;;
    --verify|--prepare) dist_args+=("$1"); shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unsupported option $1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ -n $domain ]] || { echo 'Missing Application --domain' >&2; exit 2; }
if [[ " ${dist_args[*]} " != *" --verify "* && " ${dist_args[*]} " != *" --prepare "* ]]; then
  dist_args+=(--verify)
fi
command -v python3 >/dev/null || { echo 'Python 3 required for verified package transport' >&2; exit 3; }
# Verifies/stages a release but never executes its content.
# Inspect the host BEFORE downloading/staging anything. Unknown ownership fails closed.
bash "$SCRIPT_DIR/install.sh" --dry-run --mode docker --non-interactive --domain "$domain"
# Verifies/stages a release but never executes its content.
python3 "$SCRIPT_DIR/distribution.py" "${dist_args[@]}"
