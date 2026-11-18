# Developer Toolbox Workbench / P0

## Scope

Developer Toolbox 2.3.0 replaces the composite tab bar with a searchable, categorized, accessible workbench. The existing 14 components retain their IDs and are lazy-loaded via the current addon asset route. This change adds three standalone tools (JSON Minify, JSON Diff, Docker Run to Compose), and upgrades the JWT and Regex interfaces. Six P0 tools include the advanced JSON Formatter already merged via PR #417.

## Architecture

- `ui.js`: the registry of 17 currently implemented tools. Planned P1/P2 tools are not advertised as working.
- `assets/workbench.js`: scoped navigation, category filters, favorites (IDs only in localStorage), lazy asset resolution, stale-load protection, addon unmount cleanup, keyboard navigation.
- `assets/p0-views.js`: shared P0 input/result widgets with no input-history persistence or backend submission.
- `assets/json-diff.js` and `assets/json-diff-worker.js`: JSON parsing, minify, structural diff and RFC 6902 patch, with worker timeout. Object-key ordering is ignored; arrays are compared by index.
- `assets/regex-worker.js`: browser JavaScript RegExp, captures, highlighting, replacement and line-based positive/negative test cases. 200 KB input, 1,000 matches, 1.5 second timeout.
- `assets/jwt-verifier.js`: decode is explicitly unverified; signature verification requires user-selected expected algorithm and key. Supports HMAC SHA-2, RSA PKCS#1 SHA-2 and ECDSA P-256/P-384/P-521 with SPKI public keys, checks exp/nbf claims.
- `assets/docker-convert.js`: parses a single docker run command as text; supports basic port, env, volume, bind mount, restart, network and healthcheck flags. Unsupported flags cause an error, not a silent incomplete file.

## Security and constraints

- All JWT secret inputs, JSON, Regex test text, and Docker command inputs are processed locally; they are not transmitted to the addon backend or stored in browser history.
- Web Workers execute potentially expensive Regex/JSON operations and are terminated at hard timeouts. Workers must be permitted by the site's CSP (`worker-src 'self'`).
- Text result rendering uses `textContent` or form control values. No arbitrary Docker/shell command execution.
- JSON input limit is 10 MiB characters; diff also limits nesting and changes. Regex is limited to 200,000 characters.
- Docker shell substitutions are not expanded. Review generated Compose YAML before deploying. Health checks and service names should be reviewed.
- The JWT verifier validates cryptographic signatures and time claims; it does **not** establish issuer trust, revocation, audience validity, or token authorization.

## Verification

- `node --test test/unit/developer-toolbox-p0.test.js`
- `PASSKEY_BROWSER_BIN=/path/to/chrome node --test test/browser/developer-toolbox-workbench.browser.test.js`
- Standard project `npm run ci:fast`, `npm run check` and UI7 browser workflow remain mandatory gates for the exact PR head.

## Release

This branch is a review candidate only. Do not merge or deploy without explicit owner approval.
