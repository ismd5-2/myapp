#!/usr/bin/env bash

set -Eeuo pipefail

APP_DIR="/www/wwwroot/quangit.pro"
BRANCH="main"
LOCK_FILE="/tmp/quangit-deploy.lock"
SERVICE="app"
MONGO_SERVICE="mongodb"
MONGO_WAIT_ATTEMPTS=30
MONGO_WAIT_DELAY=2

cd "$APP_DIR"
exec 9>"$LOCK_FILE"

if ! flock -n 9; then
    echo "ERROR: Another deployment is running."
    exit 1
fi

OLD_COMMIT="$(git rev-parse HEAD)"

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

rollback() {
    echo "Rolling back source and application to $OLD_COMMIT..."
    git reset --hard "$OLD_COMMIT"

    if ! ensure_mongodb; then
        echo "ERROR: Rollback could not restore MongoDB health."
        return 1
    fi

    if ! docker compose up -d --build "$SERVICE"; then
        echo "ERROR: Rollback application start failed."
        return 1
    fi

    echo "Rollback completed."
}

echo "======================================"
echo " QuangIT Production Deployment"
echo "======================================"
echo "Current commit: $OLD_COMMIT"

echo "[1/7] Fetching origin/$BRANCH..."
git fetch origin "$BRANCH"
NEW_COMMIT="$(git rev-parse "origin/$BRANCH")"

if [ "$OLD_COMMIT" = "$NEW_COMMIT" ]; then
    echo "Already up to date."
    exit 0
fi

echo "New commit: $NEW_COMMIT"
echo "[2/7] Updating source..."
git reset --hard "origin/$BRANCH"

echo "[3/7] Building application image..."
if ! docker compose build "$SERVICE"; then
    echo "Docker build failed."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[4/7] Running release checks in application image..."
if ! docker compose run --rm --no-deps "$SERVICE" npm run check; then
    echo "Release check failed."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[5/7] Checking MongoDB..."
if ! ensure_mongodb; then
    echo "MongoDB health check failed before application start."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[6/7] Starting application..."
if ! docker compose up -d "$SERVICE"; then
    echo "Application start failed."
    rollback || true
    exit 1
fi

echo "[7/7] Checking health and readiness..."
HEALTH_OK=false
for i in {1..15}; do
    if curl --silent --fail http://127.0.0.1:3000/api/system/health >/dev/null &&
       curl --silent --fail http://127.0.0.1:3000/api/system/ready >/dev/null; then
        HEALTH_OK=true
        break
    fi
    echo "Health/readiness attempt $i/15..."
    sleep 2
done

if [ "$HEALTH_OK" != true ]; then
    echo "ERROR: Health/readiness check failed."
    docker compose logs --no-color --tail=120 "$SERVICE" || true
    rollback || true
    exit 1
fi

echo "======================================"
echo " DEPLOY SUCCESS"
echo " $OLD_COMMIT"
echo "       ↓"
echo " $NEW_COMMIT"
echo "======================================"
