# EP3 — QuangIT HTTP error page manager

Scope: Admin → Website → Trang lỗi HTTP (Metronic 8.2.1). Built on EP1/EP2/CC4 main commit 95c2be5. No production or aaPanel changes in this PR.

## Administration

- New API route: /api/admin/error-pages, GET /:code, POST /:code/save, /:code/publish, /:code/restore, /:code/preview, GET /:code/preview.
- Status allowlist: 400, 401, 403, 404, 429, 500, 502, 503, 504. Invalid status rejected with real 404.
- Settings read and write permissions enforced through the existing Permission Engine and explicit checks. Gateway publication also requires system.write.
- Per-code MongoDB ErrorPage document: draft / published / monotonically incrementing revision / last 20 immutable history snapshots, optimistic CAS; audit events error-pages.save/publish/restore. No migrations.
- Supports VI/EN titles and descriptions, six-digit accent color, enable/disable customized content, responsive preview (390/1280), publication history and restore-to-draft. All values are checked server-side and escaped into EJS and standalone HTML.
- The 400/401/403/404/429/500 Express error handlers consume the published snapshot with bounded 12-second per-process cache. Other HTTP pages keep the EP2 fallback template. API JSON and Ajax error contracts are unchanged; errors remain non-cacheable.
- The editor saves only safe structured fields (text, accent, enable state). Arbitrary HTML/CSS/JS code injection is not supported by this release; custom JavaScript would be especially dangerous on recovery pages and requires a separately reviewed privileged workflow.

## Nginx 502/503/504 — offline availability constraint

The existing production Docker app container has **no shared mount** to Nginx's /www/wwwroot/quangit.pro/error-pages. EP3 must not report successful publishing of gateway HTML without changing the Nginx-served files.

- Editing, saving drafts and previewing all three gateway pages works through the Admin.
- Publishing gateway changes is disabled until a shared writable volume is provisioned AND the operator has system.write permission.
- To activate this optional publishing path, mount the host directory /www/wwwroot/quangit.pro/error-pages into the app container at exactly /app/nginx-error-pages (or another absolute path with basename nginx-error-pages), and set ERROR_PAGES_STATIC_DIR to that path. On the host, create the nonsecret marker file .quangit-nginx-shared containing quangit-ep3-shared-error-pages-v1. The server checks the marker before writing, preventing accidental publication inside a container-private directory. Grant the Node uid 1000 narrowly scoped write permissions to that directory; keep Nginx's internal exact-match aliases and avoid symlink/outside-directory access.
- Files are written to randomized temp names in the destination directory and atomically renamed. Nginx continues to serve the last published static HTML without Node, database, or external assets.
- A mount/preflight error prevents publication before the database is changed. A rare post-CAS filesystem failure is logged and marked staticSyncPending in Mongo, surfaced in Admin; retry publish after resolving filesystem issues.
- This PR does **not** alter docker-compose.yml, aaPanel Nginx config, host ownership or production files. The optional shared-mount activation requires separate approval and on-host verification.
- Never enable arbitrary template execution or user-supplied JS in offline error pages.

## Verification

Run on VPS2 isolated worktree:

    node --test test/unit/error-pages-ep3.test.js test/unit/http-error-pages-ep2.test.js test/unit/http-error-pages.test.js test/unit/nginx-error-pages.test.js
    CHROME_PATH=/usr/bin/chromium-browser node --test test/browser/error-pages-ep3.browser.test.js
    CHROME_PATH=/usr/bin/chromium-browser node --test test/browser/http-error-pages.browser.test.js
    npm run ci:fast

Verify Admin 9 statuses, vi/en, responsive 320/390/1280, draft/preview without mutating published, optimistic revision conflict, XSS escaping, history restore, static mount gate, SPA navigation cleanup, layout/permissions, JSON API.

## Release and rollback

1. Rebase/check current main after parallel work, review PR and GitHub targeted CI. Merge only after all required checks pass.
2. Deploy through normal validated pipeline; do not use manual git reset/overwrite on VPS1.
3. Check /admin?tab=errorPages only with an authorized Admin; API must be 401/403 for unauthenticated/unauthorized users. Test HTTP errors by browsing unknown page (404), not by stopping Node. Preserve EP1 Nginx fallback.
4. If regression, revert EP3 and redeploy previous combined EP2+CC4 commit. Mongo ErrorPage collection is additive and can be retained without affecting EP2.
5. Before enabling static write integration, back up Nginx static files and test an isolated Nginx canary plus rollback. VPS1 had only ~1.9 GB free (94% usage) at inspection; avoid unnecessary rebuilds until disk housekeeping.
