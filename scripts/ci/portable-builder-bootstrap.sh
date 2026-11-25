#!/usr/bin/env bash
# Dedicated, replaceable QuangIT Docker build runner. Never run production here.
set -Eeuo pipefail

MODE="${1:---check}"
# Repository comes from the Actions context or QIT_GITHUB_REPOSITORY so owner
# transfers do not require code changes. The immutable repository ID guard is
# enforced in the workflows; here we only validate the repository format.
REPO="${QIT_GITHUB_REPOSITORY:-${GITHUB_REPOSITORY:-}}"
[[ "$REPO" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$ ]] || die "QIT_GITHUB_REPOSITORY or GITHUB_REPOSITORY is required"
BUILDER_USER=quangit-builder
RUNNER_HOME=/home/quangit-builder/actions-runner
RUNNER_LABELS=quangit-builder,quangit-portable
MIN_FREE_GIB="${QIT_BUILDER_MIN_FREE_GIB:-15}"

say() { printf '[quangit-builder] %s\n' "$*"; }
die() { say "ERROR: $*" >&2; exit 1; }
require_root() { [[ "$(id -u)" == 0 ]] || die "Run as root via sudo"; }
check_host() {
  [[ "$(uname -s)" == Linux && "$(uname -m)" == x86_64 ]] || die "Linux x86_64 required"
  command -v docker >/dev/null || die "Install Docker Engine first (not Docker Desktop)"
  docker info >/dev/null || die "Docker Engine not running"
  docker buildx version >/dev/null || die "Docker Buildx plugin required"
  command -v curl >/dev/null || die "curl required"
  command -v python3 >/dev/null || die "python3 required"
  command -v sha256sum >/dev/null || die "sha256sum required"
  command -v tar >/dev/null || die "tar required"
  [[ "$MIN_FREE_GIB" =~ ^[0-9]+$ ]] || die "Invalid required free disk space"
  local free
  free="$(df -Pk /var/lib/docker | awk 'NR == 2 {print $4}')"
  (( free >= MIN_FREE_GIB * 1024 * 1024 )) ||
    die "Not enough Docker disk free; need ${MIN_FREE_GIB} GiB"
  say "Host OK: $(hostname -s), Docker $(docker version --format '{{.Server.Version}}'), free $((free/1024/1024)) GiB"
}
case "$MODE" in
  --check)
    check_host
    if id "$BUILDER_USER" >/dev/null 2>&1; then
      say "Builder user exists; runner registered: $(test -f "$RUNNER_HOME/.runner" && echo yes || echo no)"
    else
      say "Builder account not prepared"
    fi
    ;;
  --prepare)
    require_root
    check_host
    if ! getent group docker >/dev/null; then die "Docker group missing"; fi
    if ! id "$BUILDER_USER" >/dev/null 2>&1; then
      useradd --create-home --home-dir /home/quangit-builder --shell /bin/bash "$BUILDER_USER"
    fi
    usermod -aG docker "$BUILDER_USER"
    # Docker-group access is equivalent to root on this host. Keep this account
    # separate from the unprivileged QuangIT PR/test runner.
    if [[ -f "$RUNNER_HOME/.runner" ]]; then
      say "Runner already configured; not overwriting credentials or binaries"
      exit 0
    fi
    install -d -o "$BUILDER_USER" -g "$BUILDER_USER" -m 0750 "$RUNNER_HOME"
    if [[ -e "$RUNNER_HOME/config.sh" ]]; then
      say "Runner binaries exist; no re-download required"
      exit 0
    fi
    # GitHub's official release metadata supplies an authenticated SHA256 digest.
    # Do not download or execute a release if its checksum is absent.
    temp="$(mktemp -d)"
    trap 'rm -rf "$temp"' EXIT
    curl -fsS --retry 3 --max-time 25 \
      -H 'Accept: application/vnd.github+json' \
      https://api.github.com/repos/actions/runner/releases/latest > "$temp/release.json"
    python3 - "$temp/release.json" > "$temp/release.asset" <<'PY'
import json, re, sys
release=json.load(open(sys.argv[1],encoding='utf-8'))
tag=release.get('tag_name','')
if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+',tag):
    raise SystemExit("Unexpected runner release")
name=f"actions-runner-linux-x64-{tag[1:]}.tar.gz"
asset=next((x for x in release.get('assets',[]) if x.get('name')==name),None)
if not asset:
    raise SystemExit("Runner release archive not found")
url=asset.get('browser_download_url','')
digest=asset.get('digest','')
if not url.startswith("https://github.com/actions/runner/releases/download/"):
    raise SystemExit("Untrusted runner archive URL")
if not re.fullmatch(r'sha256:[0-9a-f]{64}',digest):
    raise SystemExit("No verified GitHub SHA256 on runner archive")
print(url)
print(digest.split(':',1)[1])
PY
    mapfile -t asset < "$temp/release.asset"
    curl -fLsS --retry 3 --max-time 180 -o "$temp/runner.tar.gz" "${asset[0]}"
    printf '%s  %s\n' "${asset[1]}" "$temp/runner.tar.gz" | sha256sum -c - >/dev/null ||
      die "Runner binary checksum mismatch"
    tar --no-same-owner -xzf "$temp/runner.tar.gz" -C "$RUNNER_HOME"
    chown -R "$BUILDER_USER:$BUILDER_USER" "$RUNNER_HOME"
    say "Runner binaries installed and SHA256 verified"
    say "Next: sudo bash scripts/ci/portable-builder-bootstrap.sh --register"
    ;;
  --register)
    require_root
    check_host
    # The exact repository is validated by the immutable repository ID in the
    # workflows; here we only reject a mismatched explicit override.
    if [[ -n "${QIT_GITHUB_REPOSITORY:-}" && "$QIT_GITHUB_REPOSITORY" != "$REPO" ]]; then
      die "QIT_GITHUB_REPOSITORY does not match GITHUB_REPOSITORY"
    fi
    [[ -x "$RUNNER_HOME/config.sh" ]] || die "Run --prepare first"
    if [[ -f "$RUNNER_HOME/.runner" ]]; then
      say "Already registered; no changes"
      exit 0
    fi
    [[ -r /dev/tty ]] || die "Run interactively; never send a registration token in chat/logs"
    printf 'Paste one-time GitHub runner registration token (hidden): ' >/dev/tty
    IFS= read -rs token </dev/tty
    printf '\n' >/dev/tty
    [[ -n "$token" ]] || die "Registration token required"
    name="quangit-builder-$(hostname -s | tr -cd '[:alnum:]._-')"
    (
      cd "$RUNNER_HOME"
      runuser -u "$BUILDER_USER" -- ./config.sh \
        --url "https://github.com/$REPO" --token "$token" \
        --name "$name" --labels "$RUNNER_LABELS" \
        --work _work --unattended --replace
    )
    unset token
    (
      cd "$RUNNER_HOME"
      ./svc.sh install "$BUILDER_USER"
      ./svc.sh start
      ./svc.sh status
    )
    say "Runner registered: $name with role label quangit-builder"
    say "For server replacement, remove the old runner in GitHub Settings before running the new builder"
    ;;
  *)
    echo "Usage: sudo bash $0 [--check|--prepare|--register]" >&2
    exit 2
    ;;
esac
