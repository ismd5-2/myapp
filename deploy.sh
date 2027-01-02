#!/usr/bin/env bash

set -Eeuo pipefail

# Git checkout creates new files using the current process umask. Pin it so tracked
# 100644/100755 files are materialized as 0644/0755 instead of inheriting a restrictive SSH umask.
umask 022

APP_DIR="/www/wwwroot/quangit.pro"
BRANCH="main"
LOCK_FILE="/tmp/quangit-deploy.lock"
SERVICE="app"
MONGO_SERVICE="mongodb"
REDIS_SERVICE="redis"
MIN_DOCKER_FREE_KB=524288
MIN_DOCKER_FREE_INODES=1000
MONGO_WAIT_ATTEMPTS=30
MONGO_WAIT_DELAY=2
TARGET_COMMIT=""
AWS_PREFLIGHT=false
ROLLBACK_FROM=""
ROLLBACK_SOURCE=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --preflight)
            AWS_PREFLIGHT=true
            shift
            ;;
        --target)
            TARGET_COMMIT="${2:-}"
            shift 2
            ;;
        --rollback-from)
            ROLLBACK_FROM="${2:-}"
            shift 2
            ;;
        --rollback-source)
            ROLLBACK_SOURCE="${2:-}"
            shift 2
            ;;
        *)
            echo "ERROR: Unsupported argument: $1"
            exit 2
            ;;
    esac
done

if [ -n "$TARGET_COMMIT" ] && ! [[ "$TARGET_COMMIT" =~ ^[0-9a-fA-F]{40}$ ]]; then
    echo "ERROR: --target must be a full 40-character Git commit SHA."
    exit 2
fi

if [ -n "$ROLLBACK_FROM$ROLLBACK_SOURCE" ]; then
    [[ "$(hostname -s)" = ip-172-31-31-107 && "$EUID" = 0 && "$AWS_PREFLIGHT" = false &&
        "$ROLLBACK_FROM" =~ ^[a-f0-9]{40}$ && "$TARGET_COMMIT" =~ ^[a-f0-9]{40}$ &&
        -n "$ROLLBACK_SOURCE" && "${ISMD5_DEPLOY_WORKFLOW:-}" != 1 ]] || exit 2
    cd "$APP_DIR"
    [[ "$(git rev-parse HEAD)" = "$ROLLBACK_FROM" ]] || exit 2
    UPDATE_GITHUB_REPOSITORY="$(php -r 'require $argv[1]; echo releaseEvidenceRepository(true);' \
        /www/server/app-update/verify-release-evidence.php)"
    export UPDATE_GITHUB_REPOSITORY
    if [ -z "${UPDATE_GITHUB_REPOSITORY_ID:-}" ]; then
        UPDATE_GITHUB_REPOSITORY_ID="$(php -r 'require $argv[1]; echo releaseEvidenceSource()["repositoryId"];' /www/server/app-update/verify-release-evidence.php)"
    fi
    export UPDATE_GITHUB_REPOSITORY_ID
    git fetch origin main
    AWS_BUNDLE="$(mktemp -d /tmp/ismd5-aws-rollback.XXXXXXXX)"
    trap 'rm -rf -- "$AWS_BUNDLE"' EXIT
    # Keep the installed controller contract from the running, verified baseline.
    git archive "$ROLLBACK_FROM" \
        scripts/ci/aws-source-release.py scripts/ci/production-compose-template.py \
        scripts/ci/production-target-compose-guard.py ops/production/aws-source-compose.json \
        scripts/code-editor-baseline-migrate.js scripts/release-scope.php | tar -xf - -C "$AWS_BUNDLE"
    python3 "$AWS_BUNDLE/scripts/ci/aws-source-release.py" --target "$TARGET_COMMIT" \
        --rollback-from "$ROLLBACK_FROM" --rollback-source "$ROLLBACK_SOURCE"
    exit $?
fi

# AWS uses the audited active Compose file, preserving its database containers.
# All entry points (Actions, updater and direct CLI) use this same transaction.
# Its controller and blueprint come only from the exact CI-verified main object.
if [ "$(hostname -s)" = "ip-172-31-31-107" ]; then
    cd "$APP_DIR"
    # The Actions workflow supplies its verified repository. Other entry points
    # follow the active repository selected in production provisioning. The
    # active repository (pinned by the immutable repository ID) is authoritative
    # across owner transfers, so no transfer-specific default is hardcoded.
    if [ "${ISMD5_DEPLOY_WORKFLOW:-}" != 1 ]; then
        if [ -f /www/server/app-update/verify-release-evidence.php ]; then
            UPDATE_GITHUB_REPOSITORY="$(php -r 'require $argv[1]; echo releaseEvidenceRepository(true);' \
                /www/server/app-update/verify-release-evidence.php)"
        fi
    fi
    [ -n "${UPDATE_GITHUB_REPOSITORY:-}" ] || { echo "ERROR: UPDATE_GITHUB_REPOSITORY is not configured"; exit 1; }
    export UPDATE_GITHUB_REPOSITORY
    if [ -z "${UPDATE_GITHUB_REPOSITORY_ID:-}" ]; then
        UPDATE_GITHUB_REPOSITORY_ID="$(php -r 'require $argv[1]; echo releaseEvidenceSource()["repositoryId"];' /www/server/app-update/verify-release-evidence.php)"
    fi
    export UPDATE_GITHUB_REPOSITORY_ID
    git fetch origin main
    AWS_TARGET="${TARGET_COMMIT:-$(git rev-parse origin/main)}"
    [ "$AWS_TARGET" = "$(git rev-parse origin/main)" ] || {
        echo "ERROR: AWS source release requires the current main SHA"; exit 1;
    }
    AWS_BUNDLE="$(mktemp -d /tmp/ismd5-aws-source.XXXXXXXX)"
    trap 'rm -rf -- "$AWS_BUNDLE"' EXIT
    # During the first rollout the installed verifier still requires a token
    # file. Use the configured App until the release installs its verifier.
    vault=/www/server/app-update/production-vault
    if [ "${ISMD5_CI_PUBLIC_SOURCE:-false}" = true ]; then
        [ "${ISMD5_DEPLOY_WORKFLOW:-}" = 1 ] &&
        [ -n "${UPDATE_GITHUB_REPOSITORY_ID:-}" ] &&
        [ "${ISMD5_CI_VERIFIED_SHA:-}" = "$AWS_TARGET" ] || {
            echo "ERROR: Public source requires the verified AWS workflow and exact main SHA." >&2
            exit 1
        }
        git archive "$AWS_TARGET" scripts/verify-release-ci.php scripts/ci/aws-source-recovery.py | tar -xf - -C "$AWS_BUNDLE"
    elif { [ -e "$vault/github-app.json" ] || [ -L "$vault/github-app.json" ] ||
         [ -e "$vault/github-app.pem" ] || [ -L "$vault/github-app.pem" ]; } &&
       ! grep -Fq 'function releaseCiUsesGithubApp()' /www/server/app-update/verify-release-ci.php; then
        export UPDATE_GITHUB_TOKEN_FILE="$AWS_BUNDLE/github-ci-token"
        (umask 077; php -r '
            require $argv[1];
            try {
                $token = productionInstallationToken(["actions" => "read"]);
                productionRequireRepository(productionAppRequest(
                    "verify_repository", $token, "GET", productionRepoPath($argv[2])
                ), $argv[2]);
                if (file_put_contents($argv[3], $token) !== strlen($token)) exit(1);
            } catch (RuntimeException) {
                exit(1);
            }
        ' /www/server/app-update/production-provision.php "$UPDATE_GITHUB_REPOSITORY" "$UPDATE_GITHUB_TOKEN_FILE") || {
            echo "ERROR: GitHub App CI credential unavailable" >&2
            exit 1
        }
    fi
    if [ "${ISMD5_CI_PUBLIC_SOURCE:-false}" != true ]; then
        php /www/server/app-update/verify-release-ci.php "$AWS_TARGET" || exit 1
    fi
    git archive "$AWS_TARGET" \
        scripts/ci/aws-source-release.py scripts/ci/production-compose-template.py \
        scripts/ci/production-target-compose-guard.py ops/production/aws-source-compose.json \
        scripts/code-editor-baseline-migrate.js scripts/release-scope.php | tar -xf - -C "$AWS_BUNDLE"
    AWS_ARGS=(--target "$AWS_TARGET")
    if [ "$AWS_PREFLIGHT" = true ]; then AWS_ARGS+=(--preflight); fi
    python3 "$AWS_BUNDLE/scripts/ci/aws-source-release.py" "${AWS_ARGS[@]}"
    exit $?
fi

if [ "$AWS_PREFLIGHT" = true ]; then echo "ERROR: AWS preflight requires the approved AWS host"; exit 1; fi

cd "$APP_DIR"
exec 9>"$LOCK_FILE"

if ! flock -n 9; then
    echo "ERROR: Another deployment is running."
    exit 1
fi

# E3B4B/2B: Source deployments, including legacy update-agent/forced-command
# calls, must obey the SAME exclusive lock as a future GHCR transaction.
# Any marker (even malformed or a symlink) blocks the old source-build path.
# The GHCR activator must hold LOCK_FILE while atomically installing the
# root-owned marker; after this check it cannot race a running source deploy.
GHCR_MODE_MARKER="/www/server/app-update/ghcr-production-mode.json"
if [ -e "$GHCR_MODE_MARKER" ] || [ -L "$GHCR_MODE_MARKER" ]; then
    echo "ERROR: GHCR mode marker exists or is invalid; refusing source deployment under exclusive lock."
    exit 1
fi

OLD_COMMIT="$(git rev-parse HEAD)"
FLEET_AGENT="/www/server/app-update/vps-primary-agent.php"
fleet_hook() {
    if [ -f "$FLEET_AGENT" ]; then php "$FLEET_AGENT" --release "$1"; fi
}
fleet_manager_start() {
    if [ -f "$APP_DIR/scripts/vps-fleet-worker.js" ]; then
        VPS_MANAGER_IMAGE="$(docker inspect --format '{{.Image}}' "$(docker compose ps -q "$SERVICE")")"
        export VPS_MANAGER_IMAGE
        docker compose up -d --no-deps vps-manager
    fi
}
# No checkout/build may overlap an admitted fleet mutation or a paused automatic update.
if [ -f "$FLEET_AGENT" ]; then
    fleet_wait=0
    until php "$FLEET_AGENT" --gate; do
        fleet_wait=$((fleet_wait + 1))
        if [ "$fleet_wait" -ge 20 ]; then echo "ERROR: Fleet deploy gate remains blocked; source was not changed."; exit 1; fi
        sleep 5
    done
fi

verify_release_evidence() {
    # Provider failure blocks release completion but never rolls back schema/data automatically.
    docker compose exec -T "$SERVICE" node scripts/release-smoke.js deploy-check --sha "$NEW_COMMIT" || return 1
    echo "Runtime and live providers verified; Full CI/browser certification awaits an explicitly requested run."
}

verify_production_target() {
    if [ "$(hostname -s)" = "ip-172-31-31-107" ]; then
        # Keep the migration's data-plane admission on direct/forced-command entry too.
        # This guard is read-only and comes from the exact CI-verified target object.
        TARGET_GUARD="$(mktemp /tmp/ismd5-target-compose.XXXXXXXX.py)"
        if ! git diff --quiet "$OLD_COMMIT" "$NEW_COMMIT" -- docker-compose.yml deploy/mongo-init.js ||
           ! git show "$NEW_COMMIT:scripts/ci/production-target-compose-guard.py" > "$TARGET_GUARD" ||
           ! python3 "$TARGET_GUARD" --app-dir "$APP_DIR"; then
            rm -f "$TARGET_GUARD"
            echo "ERROR: Production target Compose contract is not certified; see issue #356."
            exit 1
        fi
        rm -f "$TARGET_GUARD"
    fi
}

normalize_source_permissions() {
    local entry
    local mode
    local file
    local expected
    local actual
    local fixed=0

    while IFS= read -r -d '' entry; do
        mode="${entry%% *}"
        file="${entry#*$'\t'}"
        case "$mode" in
            100644) expected="644" ;;
            100755) expected="755" ;;
            *) continue ;;
        esac
        actual="$(stat -c '%a' -- "$file" 2>/dev/null || true)"
        if [ "$actual" != "$expected" ]; then
            echo "Source permission drift: $file mode=${actual:-missing} expected=$expected; normalizing."
            chmod "$expected" -- "$file" || return 1
            fixed=$((fixed + 1))
        fi
    done < <(git ls-files -s -z)

    echo "Source permission normalization complete: fixed=$fixed"
}

verify_source_permissions() {
    local entry
    local mode
    local file
    local expected
    local actual
    local failed=0

    while IFS= read -r -d '' entry; do
        mode="${entry%% *}"
        file="${entry#*$'\t'}"
        case "$mode" in
            100644) expected="644" ;;
            100755) expected="755" ;;
            *) continue ;;
        esac
        actual="$(stat -c '%a' -- "$file" 2>/dev/null || true)"
        if [ "$actual" != "$expected" ]; then
            echo "ERROR: Tracked source permission drift remains: $file mode=${actual:-missing} expected=$expected"
            failed=1
        fi
    done < <(git ls-files -s -z)

    [ "$failed" -eq 0 ]
}

docker_root_dir() {
    local root
    root="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
    if [ -n "$root" ] && [ -d "$root" ]; then
        echo "$root"
    else
        echo "/var/lib/docker"
    fi
}

disk_free_kb() {
    df -Pk "$1" 2>/dev/null | awk 'NR == 2 { print $4 }'
}

disk_free_inodes() {
    df -Pi "$1" 2>/dev/null | awk 'NR == 2 { print $4 }'
}

project_log_usage() {
    local service
    local container_id
    local log_path

    echo "----- Project container log files -----"
    for service in "$SERVICE" "$MONGO_SERVICE" "$REDIS_SERVICE"; do
        container_id="$(docker compose ps -q "$service" 2>/dev/null || true)"
        if [ -z "$container_id" ]; then
            continue
        fi
        log_path="$(docker inspect --format '{{.LogPath}}' "$container_id" 2>/dev/null || true)"
        if [ -n "$log_path" ] && [ -e "$log_path" ]; then
            ls -lh "$log_path" || true
        fi
    done
}

storage_diagnostics() {
    local docker_root
    docker_root="$(docker_root_dir)"

    echo "----- Filesystem usage -----"
    df -h "$APP_DIR" "$docker_root" 2>/dev/null || df -h || true
    echo "----- Filesystem inode usage -----"
    df -i "$APP_DIR" "$docker_root" 2>/dev/null || df -i || true
    echo "----- Docker storage usage -----"
    docker system df || true
    project_log_usage
    echo "----------------------------"
}


ensure_storage() {
    local docker_root
    local free_kb
    local free_inodes

    docker_root="$(docker_root_dir)"
    free_kb="$(disk_free_kb "$docker_root")"
    free_inodes="$(disk_free_inodes "$docker_root")"

    echo "Docker storage preflight: path=$docker_root free_kb=${free_kb:-unknown} free_inodes=${free_inodes:-unknown}"

    if [ -n "$free_kb" ] &&
       [ "$free_kb" -ge "$MIN_DOCKER_FREE_KB" ] &&
       [ -n "$free_inodes" ] &&
       [ "$free_inodes" -ge "$MIN_DOCKER_FREE_INODES" ]; then
        return 0
    fi

    storage_diagnostics
    echo "Cleanup requires an exact-object preview in Capacity Center; no automatic pruning is performed."

    free_kb="$(disk_free_kb "$docker_root")"
    free_inodes="$(disk_free_inodes "$docker_root")"
    echo "Docker storage after cleanup: free_kb=${free_kb:-unknown} free_inodes=${free_inodes:-unknown}"

    if [ -z "$free_kb" ] ||
       [ "$free_kb" -lt "$MIN_DOCKER_FREE_KB" ] ||
       [ -z "$free_inodes" ] ||
       [ "$free_inodes" -lt "$MIN_DOCKER_FREE_INODES" ]; then
        echo "ERROR: Docker storage is still too full for a safe deployment."
        storage_diagnostics
        return 1
    fi

    return 0
}

mongo_container_id() {
    docker compose ps -q "$MONGO_SERVICE" 2>/dev/null || true
}

mongo_health() {
    local container_id
    container_id="$(mongo_container_id)"
    if [ -z "$container_id" ]; then
        echo "missing"
        return 0
    fi

    docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container_id" 2>/dev/null || echo "unknown"
}

mongo_diagnostics() {
    local container_id
    container_id="$(mongo_container_id)"

    echo "----- MongoDB compose status -----"
    docker compose ps "$MONGO_SERVICE" || true

    if [ -n "$container_id" ]; then
        echo "----- MongoDB container state -----"
        docker inspect --format '{{json .State}}' "$container_id" || true
        echo "----- MongoDB health log -----"
        docker inspect --format '{{json .State.Health.Log}}' "$container_id" || true
    fi

    echo "----- MongoDB logs (last 120 lines) -----"
    docker compose logs --no-color --tail=120 "$MONGO_SERVICE" || true
    echo "----------------------------------------"
}

wait_for_mongodb_once() {
    local health
    local attempt

    for attempt in $(seq 1 "$MONGO_WAIT_ATTEMPTS"); do
        health="$(mongo_health)"
        if [ "$health" = "healthy" ]; then
            echo "MongoDB is healthy."
            return 0
        fi

        echo "MongoDB health attempt $attempt/$MONGO_WAIT_ATTEMPTS: $health"
        sleep "$MONGO_WAIT_DELAY"
    done

    return 1
}

ensure_mongodb() {
    echo "Ensuring MongoDB is running and healthy..."

    if ! docker compose up -d "$MONGO_SERVICE"; then
        echo "ERROR: Unable to start MongoDB."
        mongo_diagnostics
        return 1
    fi

    if wait_for_mongodb_once; then
        return 0
    fi

    echo "MongoDB did not become healthy. Restarting once..."
    if ! docker compose restart "$MONGO_SERVICE"; then
        echo "ERROR: Unable to restart MongoDB."
        mongo_diagnostics
        return 1
    fi

    if wait_for_mongodb_once; then
        return 0
    fi

    echo "ERROR: MongoDB is still unhealthy after restart."
    mongo_diagnostics
    return 1
}

ensure_redis() {
    local services
    if ! services="$(docker compose config --services)"; then
        echo "ERROR: Unable to inspect Compose services; Redis preflight was not completed."
        return 1
    fi
    # Read the full producer output before matching. grep -q can close its pipe
    # early and make Compose fail under pipefail even when Redis is present.
    if ! grep -Fxq "$REDIS_SERVICE" <<< "$services"; then
        echo "Redis service is not defined in this source revision; skipping."
        return 0
    fi

    echo "Ensuring Redis is running and healthy..."
    if ! docker compose up -d "$REDIS_SERVICE"; then
        echo "ERROR: Unable to start Redis."
        docker compose logs --no-color --tail=120 "$REDIS_SERVICE" || true
        return 1
    fi

    local attempt
    local pong
    for attempt in $(seq 1 20); do
        pong="$(docker compose exec -T "$REDIS_SERVICE" redis-cli ping 2>/dev/null || true)"
        if [ "$pong" = "PONG" ]; then
            echo "Redis is healthy."
            return 0
        fi
        echo "Redis health attempt $attempt/20: ${pong:-unavailable}"
        sleep 1
    done

    echo "ERROR: Redis is still unhealthy."
    docker compose ps "$REDIS_SERVICE" || true
    docker compose logs --no-color --tail=120 "$REDIS_SERVICE" || true
    return 1
}

rollback() {
    # Stop new hooks before checking the previous artifact against the actual DB history.
    # A failed/partial/newer migration requires operator recovery, never automatic old-source startup.
    docker compose stop "$SERVICE" || return 1
    local manifest file hash check_status=0
    manifest="$(mktemp /tmp/ismd5-migration-rollback.XXXXXX)" || return 1
    if ! git ls-tree -r --name-only "$OLD_COMMIT" migrations | while IFS= read -r file; do
        case "$file" in
            migrations/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_*.js|migrations/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-*.js)
                hash="$(git show "$OLD_COMMIT:$file" | sha256sum)" || exit 1
                printf '%s %s\n' "$(basename "$file" .js)" "${hash%% *}"
                ;;
        esac
    done > "$manifest"; then
        rm -f "$manifest"
        return 1
    fi
    chmod 0644 "$manifest"
    docker compose run --rm --no-deps -T -v "$manifest:/tmp/migration-rollback-manifest:ro" "$SERVICE" node scripts/check-migration-rollback.js /tmp/migration-rollback-manifest || check_status=$?
    rm -f "$manifest"
    if [ "$check_status" -ne 0 ]; then
        echo "ERROR: Automatic rollback blocked by migration compatibility. Keep workers stopped; review partial effects and use the migration recovery runbook."
        return 1
    fi
    export RELEASE_SHA="$OLD_COMMIT"
    echo "Rolling back source and application to $OLD_COMMIT..."
    git reset --hard "$OLD_COMMIT"
    normalize_source_permissions
    verify_source_permissions

    if ! ensure_storage; then
        echo "ERROR: Rollback does not have enough disk space."
        return 1
    fi

    if ! ensure_mongodb; then
        echo "ERROR: Rollback could not restore MongoDB health."
        return 1
    fi
    if ! ensure_redis; then
        echo "ERROR: Rollback could not restore Redis health."
        return 1
    fi

    if ! docker compose up -d --build "$SERVICE"; then
        echo "ERROR: Rollback application start failed."
        return 1
    fi

    echo "Rollback completed."
}

echo "======================================"
echo " ISMD5 Production Deployment"
echo "======================================"
echo "Current commit: $OLD_COMMIT"

echo "[1/8] Checking production storage..."
if ! ensure_storage; then
    exit 1
fi

echo "[2/8] Fetching origin/$BRANCH..."
git fetch origin "$BRANCH"

if [ -n "$TARGET_COMMIT" ]; then
    if ! git cat-file -e "$TARGET_COMMIT^{commit}" 2>/dev/null; then
        echo "ERROR: Requested target commit does not exist."
        exit 1
    fi
    if ! git merge-base --is-ancestor "$TARGET_COMMIT" "origin/$BRANCH"; then
        echo "ERROR: Requested target is not part of origin/$BRANCH history."
        exit 1
    fi
    NEW_COMMIT="$(git rev-parse "$TARGET_COMMIT")"
else
    NEW_COMMIT="$(git rev-parse "origin/$BRANCH")"
fi

if [ "$OLD_COMMIT" = "$NEW_COMMIT" ]; then
    verify_production_target
    echo "Already up to date; verifying checkout hygiene."
    normalize_source_permissions
    verify_source_permissions
    verify_release_evidence
    fleet_hook end
    fleet_manager_start
    exit 0
fi

if [ "${ISMD5_CI_VERIFIED_SHA:-}" != "$NEW_COMMIT" ]; then
    echo "Checking CI for requested commit..."
    CI_HELPER="$(mktemp /tmp/ismd5-ci.XXXXXX.php)"
    if ! git show "origin/$BRANCH:scripts/verify-release-ci.php" > "$CI_HELPER" || ! php "$CI_HELPER" "$NEW_COMMIT"; then
        rm -f "$CI_HELPER"
        echo "ERROR: CI has not passed for this exact commit."
        exit 1
    fi
    rm -f "$CI_HELPER"
fi

verify_production_target

# Legacy Compose shares this directory across checkout, replacement and rollback.
UPDATE_MARKER="$APP_DIR/locales/runtime/.managed-production-update"
UPDATE_HEARTBEAT=""
end_production_update() {
    if [ -n "${UPDATE_HEARTBEAT:-}" ]; then
        kill "$UPDATE_HEARTBEAT" 2>/dev/null || true
        wait "$UPDATE_HEARTBEAT" 2>/dev/null || true
    fi
    if [[ ! -L "$UPDATE_MARKER" && "$UPDATE_MARKER" -ef /proc/self/fd/8 ]]; then
        rm -f -- "$UPDATE_MARKER"
    fi
    exec 8<&-
}
mkdir -p "$APP_DIR/locales/runtime"
test ! -L "$APP_DIR/locales/runtime"
# Pin the original inode across checkout. A replacement belongs to another lease.
UPDATE_TEMP="$(mktemp "$APP_DIR/locales/runtime/.managed-updating-XXXXXXXX")"
exec 8<"$UPDATE_TEMP"
trap end_production_update EXIT
mv -fT "$UPDATE_TEMP" "$UPDATE_MARKER"
(
    while sleep 20 && [[ /proc/$$/fd/8 -ef /proc/self/fd/8 ]]; do
        touch -c /proc/self/fd/8 || continue
    done
) 9>&- </dev/null >/dev/null 2>&1 &
UPDATE_HEARTBEAT=$!

echo "New commit: $NEW_COMMIT"
echo "[3/8] Updating source..."
git reset --hard "$NEW_COMMIT"
normalize_source_permissions
if ! verify_source_permissions; then
    echo "ERROR: Source checkout has unreadable or non-reproducible tracked file modes."
    git reset --hard "$OLD_COMMIT"
    normalize_source_permissions
    exit 1
fi

# Only run the installer from a verified target that ships it, never on rollback to an older tree.
if git cat-file -e "$NEW_COMMIT:standalone-installer/nginx_update.py" 2>/dev/null; then
    if ! python3 -I "$APP_DIR/standalone-installer/nginx_update.py"; then
        git reset --hard "$OLD_COMMIT"
        normalize_source_permissions
        exit 1
    fi
fi

# Keep the forced-command runtime and its CI helper in sync with the pinned source.
install -d -m 0700 /www/server/app-update
if [ -d /www/server/app-update ]; then
    install -m 0600 "$APP_DIR/scripts/verify-release-ci.php" /www/server/app-update/verify-release-ci.php
    install -m 0600 "$APP_DIR/scripts/system-ci.php" /www/server/app-update/system-ci.php
    install -m 0600 "$APP_DIR/scripts/production-updates.php" /www/server/app-update/production-updates.php
    install -m 0600 "$APP_DIR/scripts/production-provision.php" /www/server/app-update/production-provision.php
    install -m 0600 "$APP_DIR/scripts/production-app.php" /www/server/app-update/production-app.php
    install -m 0600 "$APP_DIR/scripts/production-ci-observer.php" /www/server/app-update/production-ci-observer.php
    install -m 0600 "$APP_DIR/scripts/setup-ci-observer-ssh.py" /www/server/app-update/setup-ci-observer-ssh.py
    install -m 0600 "$APP_DIR/scripts/production-profiles.php" /www/server/app-update/production-profiles.php
    profile_unit=ismd5-profile-cleanup
    if [[ -f /etc/systemd/system/quangit-profile-cleanup.timer ]]; then
        [[ ! -e /etc/systemd/system/ismd5-profile-cleanup.timer ]] || { echo "Ambiguous profile timer" >&2; exit 1; }
        profile_unit=quangit-profile-cleanup
    fi
    install -m 0644 "$APP_DIR/scripts/ismd5-profile-cleanup.service" "/etc/systemd/system/$profile_unit.service"
    sed "s/^Unit=ismd5-profile-cleanup.service$/Unit=$profile_unit.service/" "$APP_DIR/scripts/ismd5-profile-cleanup.timer" > "/www/server/app-update/$profile_unit.timer.new"
    install -m 0644 "/www/server/app-update/$profile_unit.timer.new" "/etc/systemd/system/$profile_unit.timer"
    rm -f "/www/server/app-update/$profile_unit.timer.new"
    systemctl daemon-reload
    systemctl enable --now "$profile_unit.timer"
    install -m 0600 "$APP_DIR/scripts/load-balancer-agent.php" /www/server/app-update/load-balancer-agent.php
    install -m 0600 "$APP_DIR/scripts/lb-a.php" /www/server/app-update/lb-a.php
    install -m 0600 "$APP_DIR/scripts/verify-release-evidence.php" /www/server/app-update/verify-release-evidence.php
    install -m 0644 "$APP_DIR/scripts/admin-staging-runtime.cjs" /www/server/app-update/admin-staging-runtime.cjs
    git -C "$APP_DIR" rev-parse HEAD > /www/server/app-update/nginx-manager-release.new
    chmod 0600 /www/server/app-update/nginx-manager-release.new
    mv /www/server/app-update/nginx-manager-release.new /www/server/app-update/nginx-manager-release
    install -m 0600 "$APP_DIR/scripts/nginx-manager-host.py" /www/server/app-update/nginx-manager-host.py
    install -m 0600 "$APP_DIR/scripts/admin-disk-usage.py" /www/server/app-update/admin-disk-usage.py
    install -m 0600 "$APP_DIR/scripts/admin-operations-agent.php" /www/server/app-update/admin-operations-agent.php
    install -m 0600 "$APP_DIR/scripts/admin-operations-source.php" /www/server/app-update/admin-operations-source.php
    install -m 0600 "$APP_DIR/scripts/code-editor-preview.php" /www/server/app-update/code-editor-preview.php
    install -m 0600 "$APP_DIR/scripts/code-editor-preview-setup.php" /www/server/app-update/code-editor-preview-setup.php
    install -m 0600 "$APP_DIR/scripts/code-editor-preview-gateway.cjs" /www/server/app-update/code-editor-preview-gateway.cjs
    install -m 0600 "$APP_DIR/scripts/code-editor-tools.php" /www/server/app-update/code-editor-tools.php
    install -m 0600 "$APP_DIR/scripts/code-editor-publish.php" /www/server/app-update/code-editor-publish.php
    install -m 0600 "$APP_DIR/scripts/admin-assistant-patch.php" /www/server/app-update/admin-assistant-patch.php
    install -m 0600 "$APP_DIR/scripts/admin-assistant-actions.php" /www/server/app-update/admin-assistant-actions.php
    install -m 0600 "$APP_DIR/scripts/admin-assistant-status.php" /www/server/app-update/admin-assistant-status.php
    install -m 0600 "$APP_DIR/scripts/release-scope.php" /www/server/app-update/release-scope.php
    install -m 0600 "$APP_DIR/scripts/update-notes.php" /www/server/app-update/update-notes.php
    install -m 0600 "$APP_DIR/scripts/update-agent.php" /www/server/app-update/update-agent.php
    for fleet_helper in vps-host-common.php vps-primary-state.php vps-primary-agent.php vps-node-agent.php; do
        install -m 0600 "$APP_DIR/scripts/$fleet_helper" "/www/server/app-update/$fleet_helper"
    done
    install -m 0600 "$APP_DIR/deploy/Dockerfile.fleet-storage" /www/server/app-update/fleet-storage.Dockerfile
    fleet_watch=ismd5-fleet-watch.service
    if [ -d /var/lib/quangit-fleet ]; then fleet_watch=quangit-fleet-watch.service; fi
    if systemctl is-active --quiet "$fleet_watch"; then
        systemctl restart "$fleet_watch"
    fi
    install -m 0700 "$APP_DIR/deploy.sh" /www/server/app-update/deploy.sh
fi

# Preserve v1 draft ancestry using the OLD running image before replacing it.
if [ -n "$(docker compose ps -q "$SERVICE")" ]; then
    if ! docker compose exec -T "$SERVICE" node - < "$APP_DIR/scripts/code-editor-baseline-migrate.js"; then
        echo "Editor baseline migration failed; application was not replaced."
        git reset --hard "$OLD_COMMIT"
        exit 1
    fi
fi

# A host-scoped lease accounts for concurrent staging/build/backup promises.
# Keep release cleanup independent of the checkout, which rollback may replace.
CAPACITY_AGENT="/www/server/app-update/admin-operations-agent.php"
CAPACITY_LEASE_ID="$(openssl rand -hex 16)"
CAPACITY_OWNER="${NEW_COMMIT:0:32}"
release_capacity() {
    end_production_update
    if [ -n "${CAPACITY_LEASE_ID:-}" ] && [ -f "$CAPACITY_AGENT" ]; then
        printf '{"id":"%s","owner":"%s"}' "$CAPACITY_LEASE_ID" "$CAPACITY_OWNER" |
            php "$CAPACITY_AGENT" admin-operations capacity-release >/dev/null 2>&1 || true
    fi
}
trap release_capacity EXIT
if ! printf '{"id":"%s","owner":"%s","purpose":"deploy","diskBytes":2147483648,"memoryBytes":0,"ttlSeconds":3600}' "$CAPACITY_LEASE_ID" "$CAPACITY_OWNER" |
    php "$CAPACITY_AGENT" admin-operations capacity-reserve; then
    echo "ERROR: Host capacity reservation failed; build was not started."
    git reset --hard "$OLD_COMMIT"
    normalize_source_permissions
    exit 1
fi

echo "[4/8] Building application image..."
export RELEASE_SHA="$NEW_COMMIT"
if ! docker compose build "$SERVICE"; then
    echo "Docker build failed."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[5/8] Running lightweight deploy sanity check..."
if ! docker compose run --rm --no-deps "$SERVICE" npm run check:deploy; then
    echo "Deploy sanity check failed."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[6/8] Checking storage, MongoDB and Redis..."
if ! ensure_storage; then
    echo "Storage became too full during build/check."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi
if ! ensure_mongodb; then
    echo "MongoDB health check failed before application start."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi
if ! ensure_redis; then
    echo "Redis health check failed before application start."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[7/8] Starting application..."
if ! fleet_hook begin; then
    git reset --hard "$OLD_COMMIT"
    normalize_source_permissions
    exit 1
fi
if ! docker compose up -d "$SERVICE"; then
    echo "Application start failed."
    rollback || true
    exit 1
fi

echo "[8/8] Checking health and readiness..."
HEALTH_OK=false
for i in {1..180}; do
    if curl --silent --fail http://127.0.0.1:3000/api/system/health >/dev/null &&
       docker compose exec -T "$SERVICE" node scripts/internal-readiness.js "$NEW_COMMIT"; then
        HEALTH_OK=true
        break
    fi
    echo "Health/readiness attempt $i/180..."
    sleep 2
done

if [ "$HEALTH_OK" != true ]; then
    echo "ERROR: Health/readiness check failed."
    docker compose logs --no-color --tail=120 "$SERVICE" || true
    rollback || true
    exit 1
fi

verify_release_evidence
if [ -f /var/lib/quangit-vpn/owner ]; then
    vpn_project="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$(docker compose ps -q "$SERVICE")")"
    python3 -I "$APP_DIR/standalone-installer/vpn_host.py" refresh "$vpn_project"
fi
fleet_hook end
fleet_manager_start

# Provision fixed Nginx helper permissions after successful release verification.
# Provisioning itself never starts/reloads Nginx or installs packages.
if [ -f /www/server/app-update/nginx-manager-host.py ]; then
    python3 /www/server/app-update/nginx-manager-host.py --provision
    # Only a direct app vhost can match. Fleet manages its own upstream separately.
    if origin=$(docker compose exec -T "$SERVICE" node -p 'process.env.APP_URL'); then
        python3 -I /www/server/app-update/nginx-manager-host.py --notifyvn "$origin" 3000 ||
            echo "WARNING: NotifyVN Nginx configuration needs review." >&2
    fi
fi

echo "======================================"
echo " DEPLOY SUCCESS (release evidence pending)"
echo " $OLD_COMMIT"
echo "       ↓"
echo " $NEW_COMMIT"
echo "======================================"
