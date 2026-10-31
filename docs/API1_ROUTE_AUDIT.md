# API1 - Audit of router declarations

Baseline main: 69de0ee. Reproduce with node scripts/audit-api1-routes.js --json.

The static scanner covers 42 router JS files and 511 literal route declarations, including pages. This is NOT an exact count of reachable API endpoints. Runtime Addons, generated routes, mount points, comments and router aliases require separate examination.

## API groups and access

| Group | Prefix | Access |
| --- | --- | --- |
| External core | /api/core/v1 | API key header, per-key scope and privileged grant |
| Auth | /api/auth | Cookie/JWT, CSRF or narrowly scoped public route |
| Admin | /api/admin | Session, admin grant and recent-auth on sensitive changes |
| Shop | /api/shop | Session and request-specific recent-auth, wallet idempotency |
| Wallet | /api/wallet | Session and permission-specific limits |
| Webhooks | /api/admin/core/webhooks | Admin session, outbound HMAC |
| Android hooks | /api/android-automation/hooks | Signed webhook, replay protection |
| Fragments | /api/fragments | Controlled registry, conditional login |
| Addons | /api/addons, /api/core/v1/addons | Opt-in, entitlement and API scope |

For each endpoint in follow-up audits record method, fully mounted path, owner, credential, scope, CSRF, quota, inputs, outputs, PII, trace and audit logging.

## Security and compatibility policy

- Keep API keys header-only, with X-Tool-Key as supported alias; never accept query credentials.
- Docker Compose defaults RATE_LIMIT_STORE=redis. Existing API-key quota fails closed against Mongo. New RATE_LIMIT_FAIL_CLOSED switch is opt-in and defaults false. Enable only after verifying shared counter health and deliberate failure drills; otherwise fallback to memory remains.
- Keep cookie CSRF and narrow webhook exceptions unchanged.
- Preserve status/code/message/data envelope, error messageKey, existing HTTP statuses and non-API HTML error pages.
- OpenAPI /api/core/openapi.json covers external Core v1 and declared Addon routes, NOT every internal API.
- Do not change Wallet, transactions, Redis topology or production secrets/configuration in API1.

## Versioning

Existing routes remain stable. Core uses /api/core/v1. A new /v2 requires independent versioned contract, explicit breaking-change analysis, migration tests and a supported overlap period. Announce deprecation and Sunset only after identifying clients. Do not silently rename admin, wallet, Android or Addon URLs.

## Release boundary

Contract/security tests and local Fast CI must pass. Runtime Addon inventory and actual Redis multi-node failure drills remain external acceptance tasks before any claim of complete runtime coverage.

PR must stay Draft because current auto-merge workflow can merge green non-draft PRs and initiate production deployment. No automatic release is authorized in this stage.
