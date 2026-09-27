# Migration Phase 8 — Automated Tests & Regression Protection

## Goals
- Protect stable behavior before further frontend work.
- Use Node.js built-in `node:test`; no Jest/Mocha dependency.
- Keep fast unit/regression tests independent from MongoDB and HTTP listeners where possible.
- Keep integration smoke tests separate and explicitly skipped when runtime dependencies are unavailable.

## Added test coverage
- i18n locale normalization, dictionary parity and interpolation.
- `AppError` metadata/cause behavior.
- validation helpers and regex escaping (when Mongoose dependency is available).
- security headers.
- CSRF behavior for browser cookie authentication versus explicit Bearer/API credentials.
- rate limiting behavior.
- Base32 round-trip.
- RFC 4226 HOTP vectors.
- RFC 6238 SHA-1 TOTP vectors.
- Express application construction smoke test.

## TOTP improvement
`services/totp.js` now exposes small deterministic primitives (`base32Encode`, `base32Decode`, `hotp`, `totpAt`) while preserving the production API (`generateSecret`, `verify`, `keyUri`). The Base32 implementation uses a bounded bit buffer, making padding/remainder handling explicit and directly testable against RFC vectors.

## Commands
```bash
npm run test
npm run test:unit
npm run test:integration
npm run check
```

`npm run check` runs static project checks plus the fast unit/regression suite.
