# Developer Toolbox P1 vendor build

This directory produces a deterministic, self-contained classic browser script consumed by same-origin Web Workers. It does not install any dependency on production VPS or modify the backend.

## Build

From scripts/developer-toolbox-p1-vendor/:

    npm ci --ignore-scripts --no-audit --no-fund
    npm run build
    npm audit

Output: ../../examples/addons/developer-toolbox/assets/p1-standards.js

The build uses exact versions in package.json and package-lock.json. The output is committed to GitHub so the addon works without network package downloads at runtime. All input processing remains in the browser; never use external CDNs for user JSON, TOML, YAML or SQL.

Licenses and notices: THIRD_PARTY_NOTICES.md. Re-run tests and security audit when updating any dependency. The bundle must be served as a same-origin addon asset and must not be inlined into arbitrary HTML.

Version snapshots: yaml 2.9.1, smol-toml 1.9.1, sql-formatter 15.9.0, esbuild 0.28.2 (build-only).
