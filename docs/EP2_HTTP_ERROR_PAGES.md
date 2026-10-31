# EP2 — Error pages 400/401/403/404/429/500

Status: implemented in an isolated VPS2 worktree. Production release requires PR review and release gates.

## Scope and architecture

- Leave EP1 standalone Nginx fallback pages 502/503/504 unchanged.
- Six independent EJS templates: views/themes/default/error/{400,401,403,404,429,500}.ejs.
- Common CSS: public/css/http-error-pages.css, integrated with Metronic 8.2.1 (card, buttons and icons).
- Status-specific SVG art: invalid document, lock, shield, missing planet, hourglass, server issue.
- 401 links to /auth/login; 400/429/500 provide manual retry; every page provides home navigation. No automatic transactional retry.
- middleware/errorHandler.js retains original response codes, i18n and logging, and uses error/http.ejs for other codes.
- /api and /api/* continue to receive JSON responses. AJAX errors retain X-App-Page-Mode: native with the correct HTTP status.
- HTML is non-cacheable, noindex/nofollow, escapes dynamic content, and uses the request CSP nonce. Internal stack traces are never sent.

## Verification on VPS2

    npm ci --ignore-scripts --no-audit --no-fund
    node --test test/unit/http-error-pages-ep2.test.js test/unit/http-error-pages.test.js test/unit/legacy-frontend.test.js
    CHROME_PATH=/usr/bin/chromium-browser node --test test/browser/http-error-pages.browser.test.js
    npm run ci:fast
    git diff --check

Browser tests cover VI/EN, mobile 320/390, desktop 1280, light/dark, status code and no horizontal overflow.
Unit tests cover six EJS templates, API JSON, AJAX contract, i18n and response headers.

## Release/rollback

1. Review GitHub Fast CI for the exact PR head, and confirm unrelated CC3/EP1 files are not touched.
2. Deploy using the existing GitHub release pipeline once approved; do not overwrite checkout production manually.
3. Verify HTTPS, a nonexistent page returning real 404 with new design, anonymous 401/403 where appropriate, API JSON, and static CSS.
4. Revert EP2 and redeploy the previous baseline if necessary. No database migrations, Nginx config changes, or EP1 rollback required.
5. Do not intentionally trigger 429 or 500 traffic spikes on live production just to test appearance.
