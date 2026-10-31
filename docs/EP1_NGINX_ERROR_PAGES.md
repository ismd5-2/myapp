# EP1 — Standalone Nginx 502/503/504 error pages (QuangIT)

Status: implemented and tested on **VPS2 isolated Nginx Docker**, NOT installed on VPS1 production. Approval is required before modifying the aaPanel Nginx configuration.

## Incident finding (2026-11-01, Asia/Bangkok)

VPS1 aaPanel has `error_page 502 /502.html` but no `/www/wwwroot/quangit.pro/502.html`. Its `location ^~ /` proxies to Node.js at `127.0.0.1:3000`; when upstream is reset Nginx attempts to proxy `/502.html` back to the failed Node.js process. Nginx logs at 01:26:29–01:26:41 show connection resets for both `/admin?tab=core` and `/502.html`. The app container restarted/was replaced during that window; determining *why* needs separate deployment analysis.

## EP1 artifacts

- `ops/error-pages/build.py` — deterministic, dependency-free generator.
- `deploy/error-pages/{502,503,504}.html` — ~9 KB each, generated, fully self-contained HTML/CSS/SVG/JS.
- `deploy/nginx-error-pages.conf.example` — aaPanel server-level directives, internal exact-match fallbacks, HTTP status preservation and JSON API alternatives.
- `ops/error-pages/nginx-smoke.conf` and `smoke.py` — isolated real Nginx regression test, using local-only ports and disposable Docker container.
- `test/unit/nginx-error-pages.test.js` — source regression tests.

HTML works without any Node.js, EJS, CSS bundle, CDN, database or static asset route. It includes separate SVG art for each status, responsive from 320px, VI/EN, theme preference, accessible status, manual retry and up to 12 HEAD probes at 15-second intervals. The probe only indicates likely recovery; it **never automatically retries POST/payment/transactional requests**. JavaScript disabled -> usable static page with manual reload/navigation.

## Develop / verify on VPS2

Use the isolated worktree, not `/opt/ismd5/src/myapp` (a separate DB1 checkout).

```sh
cd /opt/ismd5/worktrees/ep1-nginx-error-pages-20261101
python3 ops/error-pages/build.py
node --test test/unit/nginx-error-pages.test.js
python3 ops/error-pages/smoke.py
git diff --check
```

Smoke requires Docker and image `nginx:stable-alpine`, uses ports 127.0.0.1:18752/18753/18754 (the last one intentionally unused), cleans its nginx container and mock backend on exit. Validates true upstream 502, simulated 503, true proxy timeout 504, internal-only error assets, JSON API and unchanged ordinary pages.

## Production rollout plan (NOT EXECUTED)

1. Confirm no other deployment/config-editor process is changing Nginx or app; take snapshots. Record GitHub main SHA and effective Nginx virtual host/proxy includes. VPS1 config: `/www/server/panel/vhost/nginx/quangit.pro.conf`; existing proxy snippets are under `/www/server/panel/vhost/nginx/proxy/quangit.pro/`.
2. Backup the exact aaPanel site config **and** the 3 proxy include files with timestamps; store a rollback copy outside the live config directory. Before any reload check available disk, permission, and the file content.
3. Copy generated HTML files to `/www/wwwroot/quangit.pro/error-pages/` (worker readable, 0644), write to temp files in the SAME filesystem then rename atomically. Do not point Nginx at application EJS or a Docker filesystem.
4. Update the existing aaPanel HTTPS server block with `deploy/nginx-error-pages.conf.example` directives. Remove the pre-existing duplicate `error_page 502 /502.html;` before adding the replacement; keep current 404 behavior.
5. For Nginx-generated /api errors preserve the API contract: add `error_page 502 = @quangit_api_502`, `503 = @quangit_api_503`, `504 = @quangit_api_504` **inside each applicable existing API proxy location**, including `/api/admin/`, exact upload/fragment routes, and any generic API route. Named locations come from the sample config. Keep `proxy_intercept_errors off` (default) unless a specific upstream response contract explicitly requires interception. Test precedence of Nginx `location` directives rather than assuming `/api/` overrides more-specific exact and `^~` locations.
6. Validate effective Nginx configuration: `/www/server/nginx/sbin/nginx -t -c /www/server/nginx/conf/nginx.conf`. If validation fails, restore previous config; do **not** reload.
7. Only after approved change window + green validation, issue a graceful Nginx reload. Do **not** stop production Node.js to reproduce 502; validate fallback using an isolated Nginx canary with explicit upstream-fault injection, alongside non-destructive requests to the real web/API. Verify 502/503/504 status unchanged and API still JSON.
8. Verify HTTPS, CSP behavior, mobile 320/390 and desktop 1280, English/Vietnamese, light/dark, no external dependencies or accidental exposure of fallback HTML directly. Record smoke and Fast CI results as evidence.

**Rollback:** Restore original aaPanel Nginx vhost and any modified proxy includes from backed-up versions, test with `nginx -t`, reload gracefully, and leave the static files for later removal only after successful rollback. No MongoDB migrations, Docker restarts, or frontend deployment required for this EP1 asset. An Nginx outage or VPS failure still needs CDN/secondary proxy failover (out of scope).

## Boundary with EP2/EP3

EP1 only delivers Nginx-served outage fallback. Existing Node.js HTML/JSON error routes remain unchanged, including pages 400/401/403/404/429/500. EP2/EP3 can implement admin-controlled publish/versioning and additional errors; never make the fallback dependent on the Node.js render path.
