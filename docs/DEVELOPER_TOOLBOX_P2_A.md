# Developer Toolbox P2 Phase A — 31 additional tools

Repository: issha2/myapp. Base branch: feat/developer-toolbox-p1-20261118 (Draft PR #419).
Head branch: feat/developer-toolbox-p2-core-20261118 (stacked Draft PR).
No merge, no deploy, no change to main or production VPS.

## Implemented in this phase

P2 tools #14 Integer Base, #15 Roman, #17 Color, #18 Case, #19 NATO, #20 Text/Binary, #21 Text/Unicode,
#31 Markdown → HTML, #33 HTML Entities, #35 Device Info, #37 Meta Tags, #39 MIME Types, #41 Keycode,
#42 Slugify, #43 HTML Editor, #47 Outlook Safe Links Decoder, #50 SVG Placeholder, #54 Random Port,
#63 Email Normalizer, #70 MAC Generator, #72 Math Evaluator, #73 ETA, #74 Percentage, #76 Temperature,
#78 Lorem Ipsum, #79 Text Statistics, #80 Emoji Explorer (curated), #81 String Obfuscator (ROT13),
#83 Numeronym, #84 ASCII Art (basic font), #86 IBAN Validator.

31 distinct new Workbench entries, raising the registry from 41 P0/P1 entries to 72.

## Architecture

- assets/p2-convert.js: safe pure converters, Unicode, HTML entity handling, SVG placeholders, local RNG, URL parsing.
- assets/p2-math.js: deterministic expression parser (never eval), calculations and text operations.
- assets/p2-views.js: shared vi/en UI, search/category integration, copy/download, and preview for SVG/Markdown/HTML.
- assets/p2-render.js: pinned, minified browser bundle for marked and DOMPurify; loaded only by Markdown and HTML Editor.
- scripts/developer-toolbox-p2-render/: pinned npm lockfile, reproducible build and third-party license notices.

## Security

- HTML output is sanitized by DOMPurify; preview is an iframe sandbox with CSP that blocks scripts, form submission and remote resource loads.
- SVG output uses validated dimensions, hex colors and escaped content; never interpolates untrusted markup.
- Math evaluation uses a bounded expression parser. No eval, Function or shell execution.
- Cryptographic randomness uses browser WebCrypto for MAC and port selection. MAC addresses are locally administered and unicast; selected ports are NOT guaranteed free.
- Safe Links are decoded but NEVER followed. Email local-part case is retained; we do not rewrite provider-specific addresses.
- IBAN mod-97 checksum and registered country lengths are checked offline; this is not proof of account ownership.
- Device info/keycode are displayed only in the local page. There is no keylogger, history store or network submission.
- Emoji explorer uses a curated offline sample; it is not a complete Unicode emoji database.
- Basic ASCII Art uses an embedded 3-line glyph style, not comprehensive FIGlet fonts.

## Tests

- Node 22 P2 unit tests in test/unit/developer-toolbox-p2-core.test.js (12 targeted cases).
- Existing P0/P1 unit suite retained; Chromium browser smoke opens all 31 new tools and P0/P1 routes.
- Browser tests check sanitized Markdown/HTML, 320/390/1280 viewport, vi/en, light/dark and visible-list pointer navigation.
- Prettier/static syntax and npm security audit for the pinned renderer dependency bundle are required.
- GitHub Fast CI, UI7 and real authenticated addon packaging/install tests are not considered passing while PR is Draft.

## P2 backlog still pending (17)

- Security/Crypto: #3 Token Generator, #4 Bcrypt, #5 ULID, #6 Encryption, #7 BIP39, #8 HMAC, #9 RSA Key Pair, #10 Password Strength, #11 PDF Signature Checker.
- Web: #38 TOTP/OTP.
- Media: #48 QR, #49 WiFi QR, #51 Camera Recorder.
- Network: #69 MAC Lookup.
- Other: #75 Chronometer, #77 Benchmark Builder, #85 Phone Parser.

These are deliberately not added as working Workbench tools in Phase A.
PDF cryptographic signature verification must not be represented as valid without verifying the signing certificate, signed byte ranges and CMS signature.
Cryptography/OTP/BIP39 require dedicated security threat modeling and tests before they can be accepted.

## Dependency chain and acceptance

PR #418 P0 → PR #419 P1 → this P2-A PR, all Draft.
Before release: exact-head CI, cross-PR review, lab addon packaging/update, CSP worker-src, accessibility and approval.
Do not mark Ready, merge or deploy without explicit owner authorization.
