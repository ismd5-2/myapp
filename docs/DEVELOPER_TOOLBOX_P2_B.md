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
2. Verify real authenticated QuangIT addon install/update, Workbench CSP (`worker-src 'self'`) and media permission handling on an isolated deployment.
3. Review sensitive-key exposure, BIP39 safeguards, potential browser resource exhaustion, and downloadable secrets. Enforce production controls.
4. Run exact-head GitHub Fast CI, UI7, security, dependency and regression gates without triggering automatic release workflows.
5. Require explicit owner authorization before transitioning any stacked PR from Draft to Ready or performing merge/deploy.

This document is a detailed engineering status, not production authorization.
