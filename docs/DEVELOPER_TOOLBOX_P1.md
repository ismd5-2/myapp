# Developer Toolbox — P1 implementation and handoff

Date: 18 November 2026. Repo: issha2/myapp.

## Source branch and safety
- Base branch: feat/developer-toolbox-workbench-p0-20261118 (Draft PR #418).
- P1 branch: feat/developer-toolbox-p1-20261118 (stacked Draft PR).
- No merge, deployment, production VPS edits, or branch-main changes are authorized.

## Backlog inventory: 32 P1 capabilities
Eight capabilities already existed before P1:
#1 UUID Generator (uuid-generator); #2 Hash Text (hash-generator);
#12 Base64 String (#16 Base64 File is the same base64-tools UI);
#13 Date Time Converter (timestamp-converter);
#32 URL Encoder (url-codec); #44 User Agent Parser (user-agent-parser);
#55 Crontab Generator (cron-expression).

24 new P1 Workbench tool IDs:
#22 yaml-to-json; #23 yaml-to-toml; #24 json-to-yaml; #25 json-to-toml;
#26 list-converter; #27 toml-to-json; #28 toml-to-yaml; #29 xml-to-json;
#30 json-to-xml; #34 url-parser; #36 basic-auth; #45 http-status;
#53 git-memo; #57 json-to-csv; #58 sql-formatter; #59 chmod-calculator;
#61 xml-formatter; #62 yaml-viewer; #65 regex-cheatsheet;
#66 ipv4-subnet; #67 ipv4-converter; #68 ipv4-range-expander;
#71 ipv6-ula; #82 text-diff.

Workbench: 41 entries total (17 P0 entries plus 24 new P1 entries).
Base64 string and file remain one shared existing tab; this covers two backlog entries.

## Shared architecture
- assets/p1-data.js: JSON/YAML/TOML/XML/CSV and list conversions, explicit errors.
- assets/p1-network.js: URL parser, Basic Auth, HTTP codes, IPv4 math, IPv6 ULA.
- assets/p1-developer.js: Git/Regex reference, SQL formatting, chmod, line diff.
- assets/p1-views.js: one reusable UI with input, copy, download, import file
  (max 2 MiB), output/error status; lazy-load only the requested engine.
- No new backend endpoints. All operations on local browser data.
- User content is rendered via textContent or textarea. No SQL/shell execution.
- No local-storage persistence of tool input or Basic Auth secrets.

## Explicit limitations — not a full-format parity claim
- YAML supports common scalars, nested mappings, lists and simple inline mappings.
  YAML tags, anchors, aliases, multiline/block scalars are rejected.
- TOML supports scalars, arrays, inline tables, sections and arrays of tables.
  Dates, multiline strings and special floating values are rejected.
- Full specification parity for YAML/TOML needs a maintained standards-compliant
  bundled parser. This is a known remaining P1 acceptance gap.
- XML maps attributes to @attrs, text to #text, repeated elements to arrays.
  XML mixed content is refused where ordering cannot be preserved; comments
  and complex namespaces are not faithfully represented. DTD/ENTITY input refused.
- JSON to CSV expects an array of flat objects, rejects nested objects, and
  protects spreadsheet cells against formula injection by prefixing risky text.
- SQL formatter is conservative, not dialect-complete; dollar-quoted syntax
  is rejected. Generated SQL must be reviewed.
- IPv4 range expansion is capped (default 256 addresses, maximum 4096).
- Basic Auth outputs reversible base64, not encryption. Always use HTTPS.
- Large data conversions are limited to 2 MiB; further worker/benchmark work
  is required for production-scale payloads.

## Tests and acceptance evidence
- New P1 Node tests at test/unit/developer-toolbox-p1.test.js.
- P0 tests at test/unit/developer-toolbox-p0.test.js remain applicable.
- Extended Puppeteer Chromium test at test/browser/developer-toolbox-workbench.browser.test.js
  covers P0, every P1 registered route, XML hardening, CSV formula escaping,
  IPv6 ULA, vi/en, 320/390/1280 widths, light/dark and a legacy tool.
- UI7 workflow runs the browser and P1 unit suites when PR is no longer Draft.
- Checks were run on a disposable lab copy on quangpro, not production.
- GitHub workflow SKIPPED while Draft is not a PASS. Mandatory exact-head GitHub
  CI, UI7, regression and addon packaging tests are still required.

## Pending before declaring P1 feature-complete
1. Replace conservative YAML/TOML parsers with full parsers if needed.
2. Define and document a comprehensive XML roundtrip mapping or its limits.
3. Add dialect-aware SQL formatting where required.
4. Benchmark and isolate larger data conversion jobs.
5. Audit authenticated addon install/update and browser UI in a dedicated lab.

This is a review candidate, not authorization to merge or deploy.
