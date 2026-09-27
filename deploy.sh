#!/usr/bin/env bash

set -Eeuo pipefail

APP_DIR="/www/wwwroot/quangit.pro"
BRANCH="main"
LOCK_FILE="/tmp/quangit-deploy.lock"
SERVICE="app"

cd "$APP_DIR"
exec 9>"$LOCK_FILE"

if ! flock -n 9; then
    echo "ERROR: Another deployment is running."
    exit 1
fi

OLD_COMMIT="$(git rev-parse HEAD)"

rollback() {
    echo "Rolling back source and application to $OLD_COMMIT..."
    git reset --hard "$OLD_COMMIT"
    docker compose up -d --build "$SERVICE"
    echo "Rollback completed."
}

echo "======================================"
echo " QuangIT Production Deployment"
echo "======================================"
echo "Current commit: $OLD_COMMIT"

echo "[1/6] Fetching origin/$BRANCH..."
git fetch origin "$BRANCH"
NEW_COMMIT="$(git rev-parse "origin/$BRANCH")"

if [ "$OLD_COMMIT" = "$NEW_COMMIT" ]; then
    echo "Already up to date."
    exit 0
fi

echo "New commit: $NEW_COMMIT"
echo "[2/6] Updating source..."
git reset --hard "origin/$BRANCH"

echo "[3/6] Building application image..."
if ! docker compose build "$SERVICE"; then
    echo "Docker build failed."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[4/6] Running release checks in application image..."
if ! docker compose run --rm --no-deps "$SERVICE" npm run check; then
    echo "Release check failed."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

echo "[5/6] Starting application..."
if ! docker compose up -d "$SERVICE"; then
    echo "Application start failed."
    rollback
    exit 1
fi

echo "[6/6] Checking health and readiness..."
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
    rollback
    exit 1
fi

echo "======================================"
echo " DEPLOY SUCCESS"
echo " $OLD_COMMIT"
echo "       ↓"
echo " $NEW_COMMIT"
echo "======================================"
