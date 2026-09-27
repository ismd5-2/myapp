#!/usr/bin/env bash

set -Eeuo pipefail

APP_DIR="/www/wwwroot/quangit.pro"
BRANCH="main"
LOCK_FILE="/tmp/quangit-deploy.lock"

cd "$APP_DIR"

exec 9>"$LOCK_FILE"

if ! flock -n 9; then
    echo "ERROR: Another deployment is running."
    exit 1
fi

OLD_COMMIT="$(git rev-parse HEAD)"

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

echo "[3/6] Running release checks..."
if ! npm run check; then
    echo "Release check failed."
    git reset --hard "$OLD_COMMIT"
    exit 1
fi

NEEDS_BUILD=false

if git diff --name-only "$OLD_COMMIT" "$NEW_COMMIT" | \
   grep -Eq '^(Dockerfile|docker-compose\.ya?ml|package\.json|package-lock\.json)$'; then
    NEEDS_BUILD=true
fi

echo "[4/6] Updating application..."

if [ "$NEEDS_BUILD" = true ]; then
    echo "Docker/dependencies changed - rebuilding web..."
    docker compose up -d --build web
else
    echo "Application code changed - restarting web..."
    docker compose restart web
fi

echo "[5/6] Waiting for application..."

HEALTH_OK=false

for i in {1..15}; do
    if curl --silent --fail \
        http://127.0.0.1:3000/health >/dev/null; then

        HEALTH_OK=true
        break
    fi

    echo "Health check attempt $i/15..."
    sleep 2
done

if [ "$HEALTH_OK" != true ]; then
    echo "ERROR: Health check failed."
    echo "Rolling back to $OLD_COMMIT..."

    git reset --hard "$OLD_COMMIT"

    if [ "$NEEDS_BUILD" = true ]; then
        docker compose up -d --build web
    else
        docker compose restart web
    fi

    echo "Rollback completed."
    exit 1
fi

echo "[6/6] Checking readiness..."

if ! curl --silent --fail \
    http://127.0.0.1:3000/ready >/dev/null; then

    echo "ERROR: Readiness check failed."
    echo "Rolling back..."

    git reset --hard "$OLD_COMMIT"

    if [ "$NEEDS_BUILD" = true ]; then
        docker compose up -d --build web
    else
        docker compose restart web
    fi

    echo "Rollback completed."
    exit 1
fi

echo "======================================"
echo " DEPLOY SUCCESS"
echo " $OLD_COMMIT"
echo "       ↓"
echo " $NEW_COMMIT"
echo "======================================"
