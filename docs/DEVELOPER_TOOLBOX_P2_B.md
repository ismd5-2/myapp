# Developer Toolbox — P2 Phase B (Security, Media and Interaction)

Date: 2026-11-18. Repository: `issha2/myapp`.

## Source and release gate

- Stacked source: `feat/developer-toolbox-p2-security-media-20261118`, based on Draft P2-A PR #420.
- Dependencies: Draft PR #418 (Workbench/P0) → Draft PR #419 (P1) → Draft PR #420 (P2-A) → Draft P2-B PR.
- No merge, production deployment, or modification of `main` is authorized. Keep every PR Draft: the repository's Ready workflows can auto-merge/deploy.

## The 17 P2-B backlog entries

| Backlog | Tool ID | Implementation and caveat |
|---|---|---|
| 3 | token-generator | WebCrypto CSPRNG, 8–256 bytes, hex/base64url |
| 4 | bcrypt-tool | bcrypt hash/verify, cost 8–12, 72-byte password truncation warning |
| 5 | ulid-generator | Offline ULID |
| 6 | encryption | AES-256-GCM / PBKDF2 SHA-256 310k, salted, authenticated ciphertext |
| 7 | bip39 | English BIP39 generate/validate **testing only**, never real wallet secrets |
| 8 | hmac-generator | HMAC SHA-256/384/512 |
| 9 | rsa-keypair | WebCrypto RSA-OAEP 2048/3072, PEM export, key handling warning |
| 10 | password-strength | zxcvbn with offline dictionaries, no breach lookup |
| 11 | pdf-signature-checker | **ByteRange inspector only, UNVERIFIED; cryptographic CMS/certificate verification NOT implemented** |
| 38 | otp-generator | TOTP RFC 6238 SHA1/256/512; 6/8 digits, 30 seconds |
| 48 | qr-code | Offline QR SVG generation |
| 49 | wifi-qr | WPA/WEP/open network QR; password encoded in QR, not stored |
| 51 | camera-recorder | Explicit permission, MediaRecorder, 60s timeout, local WebM download, track cleanup |
| 69 | mac-lookup | Offline oui-data 54,481 6/7/9-hex prefixes with same-origin decompression Worker |
| 75 | chronometer | Stopwatch based on performance.now |
| 77 | benchmark-builder | Bounded microbench for JSON.parse/stringify and URI encoding, no arbitrary code execution |
| 85 | phone-parser | Offline libphonenumber-js, default VN and country selector; validity not ownership |

P2-B adds 17 registered Workbench entries. P0/P1/P2-A together registered 72; total Workbench entries = **89**, representing 86 planned backlog capabilities and 3 retained legacy utilities.

## Architecture and safety

- `assets/p2-security.js`, `assets/p2-security-views.js`: crypto primitives and UI. Input secrets must not be persisted, logged or transmitted.
- `assets/p2-security-vendor.js`: offline bcrypt, BIP39, ULID, zxcvbn bundle.
- `assets/p2-media-views.js` and `p2-media-vendor.js`: local QR, WiFi QR, phone and user-consented camera.
- `assets/p2-extras-views.js`, `p2-oui-worker.js`, `p2-oui-data.js`: stopwatch, safe bench, local OUI lookup with DecompressionStream.
- Vendor builds in `scripts/developer-toolbox-p2-advanced` pinned by `package-lock.json`; bundled license text included.
- Browser-only assets. No remote APIs, no arbitrary code execution, no installation of server endpoints.
- PDF signature *presence/structure* must not be presented as a verified digital signature.
- BIP39 is explicitly testing-only. Do not enter recovery phrases from any funded wallet.
- Camera media stream requires browser permission, never autostarts, stops tracks after recording or unmount and never uploads.
- MAC OUI vendor prefix registration is only informative, not proof of manufacturer/ownership.
- Offline phone validation is not proof a phone number is active.
- The OUI database is a time-bounded snapshot; vendors may change. Tests cover compressed index resolution.

## Tests and current evidence

- P2-B: `test/unit/developer-toolbox-p2-advanced.test.js` includes token entropy, AES wrong-key/tamper, HMAC vector, RSA-OAEP roundtrip, RFC6238 TOTP vector, BIP39/bcrypt, PDF UNVERIFIED, QR/phone, 54k OUI index and 89 tool registry.
- P0+P1+P2-A+P2-B: **42/42 lab unit tests PASS** on Node.js 22.
- Chromium browser regression: **PASS** with P0/P1/P2-A/P2-B, QR, media recording using a fake camera (not a real camera), password, PDF, OUI and 6 viewport/theme/language smoke combinations.
- Bundled vendor dependencies audited locally: 0 reported vulnerabilities on 18 Nov 2026. This does not replace ongoing audits and code security review.
- Handwritten sources pass Prettier and Node syntax checks; generated assets are excluded from formatting and reproducible with pinned builds.

## Remaining release blockers

1. PDF full CMS signing-certificate and signed ByteRange validation is **not implemented**. Replace with full verifier or retain inspector naming and explicit UNVERIFIED.
2. Authenticated lab install/enable/upgrade, Workbench CSP and simulated camera QA now pass; real-device camera permission still needs acceptance.
3. Review sensitive-key exposure, BIP39 safeguards, potential browser resource exhaustion, and downloadable secrets. Enforce production controls.
4. Run exact-head GitHub Fast CI, UI7, security, dependency and regression gates without triggering automatic release workflows.
5. Require explicit owner authorization before transitioning any stacked PR from Draft to Ready or performing merge/deploy.

This document is a detailed engineering status, not production authorization.

## Post-review hardening (18 Nov 2026)

- Fixed an asynchronous UI race: clicking **Clear data** during an in-flight security operation
  now invalidates its result **and** re-enables Run, so a fresh operation can start.
  Browser regression explicitly reproduces the previous failure and checks that stale
  results never overwrite a fresh result.
- Corrected malformed escaped newlines in .prettierignore so the generated P2 renderer,
  security/media bundles and OUI snapshot are not accidentally reformatted by Fast CI.
- The project-wide static banking scan initially matched a false positive in the
  minified zxcvbn wordlist. Password dictionaries are now shipped as two separate
  compressed chunks, so the strict banking scan remains active on **all** addon JS files.
- Verified exact upstream PR #421 head 1dd9940106895a62a4fb212fe3fb0e8f8353fa8b
  in an isolated quangpro worktree before the fix: 42/42 unit tests and the Chromium
  integration test passed. After the UI fix: 42/42 unit tests and 2/2 Chromium browser
  tests passed. These **local tests are not GitHub Actions CI certification**.
- The PDF signature feature still reports **UNVERIFIED**; full CMS and trust chain
  validation remains an explicit release exception. Draft-only / no merge / no deploy
  restrictions are unchanged.

## P2-B installability follow-up

- Split the full pinned zxcvbn dictionaries into two deterministic offline gzip/base64 JS assets
  (~640 KB each) and reduced p2-security-vendor.js to ~91 KB, maintaining the full
  password-estimator dictionaries. The Password Strength tool lazy-loads both chunks;
  no remote services or user-data submission.
- The existing 1 MiB-per-file, 2 MiB ZIP, 4 MiB-expanded and 100-entry gates remain
  unchanged. The manifest's separate per-addon display-asset enumeration cap is
  40 only for developer-toolbox, 20 for other addons.
- After packaging: ZIP 1,970,559 bytes, expanded 3,437,149 bytes, 98 files,
  max individual 777,151 bytes and 34 explicitly declared assets. Native addon
  package inspect and authenticated browser lab install passed.
- Local Chromium and unit checks include full Password Strength dictionary initialization.

## Follow-up QA: isolated addon lifecycle and legacy browser regression

- Repaired the legacy JSON Formatter browser test to use the P0 Workbench tool tab
  (data-tool-id="json-tools"), resolve same-origin lazy assets and select its
  mobile sidebar tab consistently. All 6 vi/en x 320/390/1280 subcases
  **PASS** (Node 22 / Chromium); the Node test runner reports 7/7 passed
  including the parent test.
- P0/P1/P2 core/advanced and addon unit tests: **55/55 PASS on Node 22.23.4**.
  Workbench + addon lifecycle browser tests: **3/3 PASS** on Node 22.
- Added test/integration/developer-toolbox-lab-mongo.test.js, gated to the
  disposable loopback-only MongoDB 127.0.0.1:37439/quangit_toolbox_lab.
  It installs Developer Toolbox 2.6.0 through the addon manager with a test
  admin actor, enables it, changes access to admin, upgrades a fixture archive
  to 2.6.1, verifies preserved access/enabled state/history, and checks the
  backup plus split dictionary asset. **1/1 PASS** on Node 22.
  This is a manager-backed install/update, NOT an authenticated browser UI test.
  The disposable container was stopped and removed; no production DB used.
- Local check:deploy, check:static, release hygiene, Prettier, and package
  inspection passed on the earlier hardening head. GitHub exact-head CI and
  physical camera tests and formal security review remain outstanding release gates.
- Release safety unchanged: **remain Draft, do not merge or deploy**.
  The PDF ByteRange inspector is still cryptographically **UNVERIFIED**.

## CSP browser acceptance follow-up

- A read-only check of the public quangit.pro response on 18 Nov 2026
  confirmed enforced worker-src 'self' blob:, img-src 'self' data: blob:
  and media-src 'self' data: blob: directives. No production change was made.
- The isolated Workbench Chromium fixture now enforces an analogous
  production CSP, captures securitypolicyviolation events and asserts no
  script-src, worker-src, img-src, media-src or frame-src violations.
  Both browser cases **PASS** on Node 22 (including worker and media flows).
- Authenticated full-app lab install, browser ZIP upgrade and enforced CSP have been tested;
  physical-device camera permission remains for final acceptance.

## Authenticated addon UI and scoped camera policy acceptance

- New test/browser/developer-toolbox-auth-install.browser.test.js is gated
  to a disposable MongoDB on 127.0.0.1:37441, with fresh addon directory and
  synthetic admin browser session. The real Express admin utility library
  installs Developer Toolbox 2.6.0 (HTTP 200), enables it, and opens the
  installed Workbench showing 89 tools: **1/1 PASS** on Node 22/Chromium.
- The same authenticated browser test loads both split offline zxcvbn dictionary
  assets, identifies password123 as weak without submitting the password,
  produces an offline QR SVG, and preserves the PDF inspector's explicit
  non-verification disclaimer.
- Chromium's fake-device flags validate camera startup, MediaRecorder stop,
  a downloadable video Blob, and stream release. **Simulated camera only**:
  no real physical camera or user-owned device was accessed.
- The test uncovered an actual Permission-Policy defect: global camera=()
  and microphone=() previously blocked camera permissions regardless of
  user consent. middleware/securityHeaders.js now allows only the exact
  /addons/developer-toolbox page (including trailing slash) to request
  same-origin camera and microphone; every other route continues denying.
  User click and browser permission prompt are still mandatory.
- test/unit/developer-toolbox-camera-policy.test.js guards the narrow allowlist
  and blocked variants. Security/relevant addon unit regression:
  **47/47 PASS**. Authenticated full-app P2 browser: **1/1 PASS**.
- Lab Mongo container required a raised file-descriptor soft limit
  (16,384 instead of Docker default 1,024) after an earlier repeated test run
  exhausted descriptors. Production was not accessed or reconfigured.
- Still outstanding: exact-head GitHub Actions CI on Draft PR, real
  camera/microphone testing on a physical device and formal crypto security review.
  No merge/deploy authorized.

## Authenticated browser ZIP update regression

- The isolated authenticated Chromium test now also visits Admin Dashboard
  Addons, uploads a **synthetic** 2.6.1 ZIP produced from the bundled official
  2.6.0 source with only the version field changed, and exercises the actual
  package inspection, checksum/native-code approvals, and ZIP install UI.
- The test explicitly awaits the completed POST /api/admin/addons/install
  response and requires **HTTP 200**, avoiding a false PASS from an interim
  MongoDB document update before the HTTP request finishes.
- The persisted document has version 2.6.1, stays enabled, preserves 2.6.0
  as the previous history item and records an accessible backup.
  **1/1 authenticated browser end-to-end PASS** on Node.js 22 / Chromium,
  including previous P2 crypto, QR, simulated camera and PDF warning checks.
- The synthetic release is a test fixture only, not an official published
  Developer Toolbox version. The disposable MongoDB container and test
  port must be removed after test execution.
- Remaining independent gates: exact-head GitHub CI (Draft PR excluded from
  normal checks), a **physical** camera/microphone test, and formal review
  of sensitive cryptographic functions. PDF ByteRange is **UNVERIFIED**.

## Sensitive-input and bounded PDF parsing hardening

- Corrected Bcrypt and Password Strength input masking: both now use a
  native HTML input[type=password] with new-password autocomplete instead of
  a textarea plus the non-standard -webkit-text-security CSS property. The
  existing Bcrypt hash-verification textarea remains separate.
- Workbench Chromium regression now checks native password field semantics;
  the authenticated addon install/update/P2 browser suite checks masked
  Password Strength entry and that test-only password data is not submitted.
  **Authenticated UI 1/1 PASS; Workbench Chromium 2/2 PASS.**
- Bounded PDF ByteRange inspection to **20 parsed matches plus one overflow
  check**, avoiding the memory costs of creating an array containing every
  marker in a potentially adversarial 20 MiB input. The explicit
  additionalFieldsOmitted property flags truncated reports.
- Added a 50,000-marker synthetic test: **P2 security and related permission
  tests 12/12 PASS**. All PDF results remain structural-only
  **UNVERIFIED**; no CMS signature, revocation or certificate-chain
  verification is claimed.
- Exact PR head should still complete official GitHub CI, real device
  camera/microphone and a formal independent cryptographic security review.
  No permission to merge or deploy has been given.

## Local Fast CI and full UI7 gate on security-hardening head

- On commit bec118869f7696e4897d469d7d9f1ac20e47d41e, `scripts/ci-fast.js`
  compared the full P0/P1/P2-A/P2-B stack to main
  (2496630761c034f76d6ffd7cd1421291e24bd500) using **Node.js 22**:
  all selected checks passed, including **98/98 targeted unit tests**,
  syntax, Prettier, static project checks and release hygiene.
- Reproduced the test-file list from `.github/workflows/ui7-user-addon.yml`
  on `quangpro`, with Node.js 22, local Chromium and a disposable MongoDB 8
  replica set at **127.0.0.1:27017/app_ci**. The exact UI7 test-file list
  finished **57/57 PASS, 0 failed**, including JSON Formatter, Workbench,
  P2 race, i18n/responsive variants, Addon/PWA, deposits and shop regressions.
- The first local attempt used isolated port 37442, which three older UI3
  tests explicitly reject in a precondition assertion. It was rerun using
  the workflow's expected 27017 URI; **all 57 passed without application
  changes**. These were fixture configuration failures, not a production bug.
- Disposable MongoDB container and host port 27017 removed/released after
  acceptance. No production services, databases, deploys or credentials used.
- This is local CI **equivalent test selection**, not a GitHub Actions job or
  official exact-head status; the lab used MongoDB 8 versus the workflow's
  MongoDB 7. Draft PR gating still leaves **GitHub exact-head CI pending**.
  Physical camera permission and formal crypto review also remain.

## Additional security review: TOTP data minimization and Base32 validation

- The TOTP Generator now renders the Base32 secret with a native
  `input[type=password]` rather than a readable textarea. Its autocomplete
  is `off` to avoid treating the OTP seed as an account password. An active
  secret and any selected PDF input are cleared when their tool panel is
  detached; the existing Clear button also clears all input fields.
- The full-app authenticated Chromium test generates a synthetic TOTP seed,
  computes a six-digit OTP, asserts that neither the seed nor a sample
  password appears in tested network request URLs/bodies or local/session
  storage, and confirms the detached OTP field is empty after navigation.
  Workbench browser regression verifies native password input semantics.
- `unb32()` now rejects malformed Base32 padding, invalid encoded lengths,
  noncanonical nonzero trailing bits, non-string values, and inputs above
  4096 characters before normalization. TOTP rejects negative and
  out-of-range timestamps. RFC 6238 vectors remain valid. These changes
  prevent distinct mistyped strings silently decoding to the same OTP key.

### Threat model and remaining limitations (NOT independent certification)

- Sensitive operations use browser-side WebCrypto or bundled offline
  libraries. The exercised test flows do not transmit or store test secrets;
  this does not guarantee protection against hostile browser extensions,
  compromised devices, or future XSS in the containing application.
- Key material and generated BIP39 phrases may intentionally appear in the
  output field and, after an explicit Copy click, on the system clipboard.
  JavaScript strings and browser clipboard history cannot be guaranteed
  to be securely overwritten. Keep the existing test-only BIP39 warning;
  do not use these tools to protect funded wallets or high-value keys
  without a separate audited security process.
- AES-GCM encryption derives a key using 310,000 PBKDF2-SHA256 iterations,
  with random 16-byte salt and 12-byte IV. Strong passphrases are still
  essential; the design is not a substitute for independent crypto review.
  Bcrypt retains the documented first-72-UTF-8-byte restriction.
- The PDF Signature Inspector is STRUCTURAL ONLY and always UNVERIFIED:
  it does not validate signed CMS, certificate trust chains or revocation.
- Camera permissions require an explicit user gesture and browser grant;
  the lab exercised a fake Chromium camera only. On a real physical
  camera-capable device, test permission denial, grant, start, stop, download,
  microphone opt-in, track cleanup on tab switch and 60-second cutoff
  on a trusted HTTPS test origin before release acceptance.
- GitHub Actions exact-head checks are still pending while the PRs remain
  Draft. Laboratory Fast CI and UI7 results must not be presented as
  GitHub Actions success.

## Final lab verification after TOTP/Base32 hardening

- Authenticated Chromium install/enable/P2 flow and synthetic ZIP upgrade:
  **1/1 PASS** against an isolated full QuangIT app and disposable
  loopback MongoDB. The same test checks a masked TOTP seed, generated
  six-digit code, no matching test secret in exercised requests or browser
  local/session storage, and blanked seed after leaving the panel.
- Workbench responsive/i18n/Clear browser regression: **2/2 PASS**.
- Fast CI against main (2496630761c034f76d6ffd7cd1421291e24bd500)
  on the TOTP/Base32 hardening commit 3200ef2a8b57cd1b29aa633ff78bcfcf1e755bc9:
  **99/99 PASS** on Node.js 22. Static checks, Prettier, release hygiene
  and check:deploy all passed.
- Full UI7 workflow test-file selection, local Chromium and disposable
  MongoDB 8 on the workflow's expected loopback port: **58/58 PASS**.
  Unlike the GitHub workflow, the lab used MongoDB 8, not 7.
- Both disposable lab MongoDB containers were deleted and ports 27017
  and 37441 were released. No merge, deploy, or production mutation.
- **Outstanding before release:** an actual exact-head GitHub Actions
  verification (Draft PR CI filters skip this branch), real-device
  camera/microphone acceptance, and independent crypto security review.
  PDF CMS/certificate verification is not implemented (UNVERIFIED).
