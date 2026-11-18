# Developer Toolbox P1 — Standards hardening (18 Nov 2026)

## Scope, branch and release status

- Repository: issha2/myapp.
- Base: Draft PR #418 (feat/developer-toolbox-workbench-p0-20261118).
- Changes live on stacked Draft PR #419 (feat/developer-toolbox-p1-20261118).
- No merge, no deployment, no change to the production VPS or main.

## Delivered functionality

- 32 P1 backlog capabilities: 24 new Workbench tool entries and eight capabilities inherited from pre-existing components.
- YAML 1.2 through yaml 2.9.1, including comments, aliases/anchors, block scalars, duplicate-key detection and maxAliasCount 50.
- TOML 1.1 via smol-toml 1.9.1, including dates, multiline strings, arrays/tables, duplicate-key checks.
- SQL formatting via sql-formatter 15.9.0 with 13 dialect choices (SQL, PostgreSQL, MySQL, MariaDB, SQLite, T-SQL, PL/SQL, BigQuery, DB2, Snowflake, Spark, Redshift, Trino).
- Browser-only worker isolation for structured data conversions, SQL formatting and Text Diff, with a 15 second timeout and manual cancel.
- XML compact mapping remains available, and XML AST mode retains ordered child nodes, namespaces, attributes, text, CDATA, comments, and processing instructions.
- Updated P1 UI: dialect selector, XML compact/preserve selector, clear error and loss-warning states.
- Input size limit 2 MiB (and 200 kB for SQL); conversion workers cannot send data to the addon backend.

## Safety and non-lossy behavior

- TOML contains no null type: conversion from JSON/YAML with null is rejected, including deeply nested nulls.
- TOML stringify output is parsed back and compared to the source to prevent silent field/type loss.
- TOML typed dates are converted to ISO text for JSON/YAML with an explicit visible warning about loss of date/time type information.
- YAML unknown tags, duplicate keys and excessive alias expansion are rejected. Crypto/privacy boundary stays browser-local.
- XML rejects DTD/entities. Compact XML mapping warns of potential loss and refuses mixed content/comments/CDATA; preserve mode creates a structured AST.
- XML AST round trips are structural, not byte-for-byte: declaration formatting may normalize. Preserve mode does not execute scripts.
- CSV spreadsheet-formula escaping intentionally modifies suspect string cells; report this as a safety transformation.
- Worker loads from same-origin addon assets. Production CSP must allow worker-src 'self' or equivalent.

## Reproducible third-party bundle

- Built from scripts/developer-toolbox-p1-vendor/standards-entry.js, with pinned package-lock.json.
- Dependencies: yaml 2.9.1 (ISC), smol-toml 1.9.1 (BSD-3-Clause), sql-formatter 15.9.0 (MIT), esbuild 0.28.2 build-only (MIT).
- Run npm ci --ignore-scripts --no-audit in scripts/developer-toolbox-p1-vendor/, then npm run build.
- Bundled asset: examples/addons/developer-toolbox/assets/p1-standards.js, approximately 414 KiB.
- Third-party license text is included at scripts/developer-toolbox-p1-vendor/THIRD_PARTY_NOTICES.md.
- Isolated lab npm audit found zero vulnerabilities in pinned dependencies on 18 Nov 2026; future audits remain required.

## Verification and limits

- P0/P1 Node.js 22 unit suite covers parsers, roundtrips, invalid data, TOML type loss, SQL dialects, IPv4/CIDR and privacy; see test/unit/developer-toolbox-p1.test.js.
- Headless Chromium exercises all 24 new P1 tool routes and the existing P0/legacy regressions; XML preserve and invalid DTD, TOML warnings and SQL dialects are covered.
- Browser viewport/theme matrix: 320/390/1280 pixels, vi/en, light/dark.
- GitHub exact-head Fast CI and UI7 are not considered passing while PR remains Draft. Full CI, real authenticated Metronic UI, addon install/update and performance benchmarks in deployed lab are pending.

## Remaining risks

- XML compact mapping is intentionally not a general lossless XML↔JSON converter. Use the AST option to preserve structure.
- TOML typed dates cannot be represented natively in JSON; warnings are shown.
- Vendor bundle adds roughly 414 KiB to the addon, lazy-loaded in a worker only when standards operations are requested.
- Worker CSP and real addon packager behavior must be verified before Ready/merge.
- Production deployment requires separate explicit authorization and completed release gates.
