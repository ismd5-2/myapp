# External Provider & Release Smoke Matrix

Core foundation: **1.38.1**; R2 automation: **1.41.0**. See [AUTOMATED_RELEASE_EVIDENCE.md](AUTOMATED_RELEASE_EVIDENCE.md).

P7 closes the gap between “CI says the code works” and “the real external provider accepts the production configuration”.

## Principles

- Production secrets never enter GitHub CI.
- Credential-dependent live provider smoke runs on the deployed server using the already configured encrypted credentials; production browser smoke runs from GitHub after deploy so the VPS does not need to spend scarce RAM/swap on Chromium.
- Evidence stores only sanitized status/metadata, never OAuth tokens, CAPTCHA secrets, SMTP passwords or S3 credentials.
- Evidence is valid only for the current core version and exact deployed commit SHA.
- Evidence older than 7 days is STALE.
- A production-enabled provider is release-blocking until it has current PASS evidence.
- Configured but inactive providers are INACTIVE; missing providers are NOT CONFIGURED, not false failures.

## Release SHA

The deploy pipeline exports the exact CI-verified Git commit into the Docker build. Dockerfile bakes it as RELEASE_SHA.

Provider evidence therefore records both coreVersion and releaseSha. A smoke result from an older commit cannot make a newer release ready.

## Provider matrix

| Provider | Required when | Live smoke |
| --- | --- | --- |
| Google OAuth | Google login enabled | Sends an intentionally invalid authorization code to Google's token endpoint. invalid_grant proves the configured OAuth client is accepted without logging in a user. |
| Facebook OAuth | Facebook login enabled | Requests a short-lived app access token with the configured App ID/secret, discards the token immediately and stores only success metadata. |
| reCAPTCHA v2 | v2 is selected/enabled | Calls Google siteverify with the configured secret and an intentionally invalid response. Secret errors fail the smoke. |
| reCAPTCHA v3 | v3 is selected/enabled | Same secret-validation strategy as v2; normal score/action validation remains covered by application tests. |
| Turnstile | Turnstile selected/enabled | Calls Cloudflare siteverify with an intentionally invalid response and requires the secret itself to be accepted. |
| Telegram OTP | Telegram login enabled | Calls Telegram getMe; no OTP is sent and no user/chat is changed. |
| SMTP | SMTP configured | Real SMTP connection/TLS/authentication via Nodemailer verify(). No email is sent by the automatic release smoke. |
| S3/R2/MinIO media | storage driver = s3 | HeadBucket + temporary put/get/SHA-256/delete roundtrip. |
| S3/R2/MinIO backup | offsite backup enabled | HeadBucket/list check against the configured backup destination. P3 remains responsible for full encrypted restore drills. |
| Production Browser | always | GitHub post-deploy Chromium checks the real production login/register pages on desktop/mobile, vi/en, provider button visibility and active CAPTCHA runtime; production only stores SHA-bound evidence. |
| Admin Browser Matrix | always | GitHub CI runs authenticated admin navigation + theme/i18n/mobile regression on disposable MongoDB; successful CI is recorded after deployment as release evidence. |

## Production baseline during P7 rollout

The first 1.38.0 live smoke correctly exposed that the Google/Facebook values were placeholders, not registered provider credentials. The administrator confirmed those providers are not yet registered, so both social login methods were disabled in production instead of treating placeholder values as release blockers. Google reCAPTCHA v2 and SMTP remain active; reCAPTCHA v3 is configured but inactive, while Turnstile, Telegram OTP, media S3 and P3 offsite storage are inactive.

Only providers actually enabled in production are release-blocking. Google/Facebook remain available to configure later and become required immediately when enabled.

## Evidence model

ProviderSmoke stores provider ID, PASS/FAIL/INACTIVE/NOT_CONFIGURED, evidence source, environment, core version, release SHA, duration, sanitized details/error, actor and timestamps. No response token or credential is persisted.

## Admin UI

Hệ thống → Provider & Release Smoke uses Metronic cards to show configured/active state, PASS/FAIL/STALE/INACTIVE/NOT CONFIGURED, last smoke timestamp, duration, source, version/SHA, sanitized failure details, one-provider smoke and run-all-active smoke.

Release readiness is true only when every required provider, including browser evidence, is current PASS.

## CLI

Status only:

    npm run release:smoke -- status

Run all live providers currently enabled:

    npm run release:smoke -- providers

Run public production browser smoke from a runner with Chromium:

    PUBLIC_SMOKE_ORIGIN=https://quangit.pro PUBLIC_SMOKE_SHA=<full-sha> PASSKEY_BROWSER_BIN=/path/to/chromium npm run release:browser-smoke

Legacy manual browser assertions (diagnostic only; cannot satisfy the R2 release gate):

    npm run release:smoke -- record-browser-public --status pass --sha <40-char-sha> --run-id <workflow-run-id>
    npm run release:smoke -- record-browser-ci --status pass --sha <40-char-sha> --run-id <workflow-run-id>

Both records must use the exact deployed release SHA and current core version. The R2 pipeline records verified evidence automatically after reading completed Full CI metadata and required job outcomes from GitHub.

## Browser matrix

CI browser regression covers login/auth, authenticated admin deep link, Provider & Release Smoke lazy module, desktop 1440×900, mobile 390×844, no horizontal overflow, Vietnamese/English, dark theme persistence and JavaScript page errors.

The live production browser smoke additionally checks the real production domain, enabled social-login buttons and active CAPTCHA provider runtime.

## Rollback paths

### Google OAuth / Facebook OAuth

If a live smoke fails, keep password/passkey login available, disable only the failing social provider, correct callback/client configuration, re-run smoke and re-enable only after PASS.

### CAPTCHA

If the selected provider fails, switch to another already configured CAPTCHA provider when available. Otherwise disable CAPTCHA only through Admin after considering abuse risk, while keeping login rate limiting and Security Defense active.

### Telegram OTP

If Telegram fails, disable Telegram login. Password, passkey and configured social login methods remain independent.

### SMTP

If SMTP authentication fails, keep messages in Email Outbox/history, repair host/port/TLS/auth/from settings, run SMTP smoke, then retry queued messages only after PASS. Automatic P7 smoke never sends a real email.

### S3 / R2 / MinIO media

If object storage fails, do not delete the bucket. Repair credentials/endpoint/region and use the existing storage migration workflow if switching drivers. Require a roundtrip PASS before declaring the provider healthy.

### P3 offsite backup

If offsite backup storage fails, local backup remains the fallback. Repair provider connectivity, upload a fresh DR-ready backup, then run the P3 offsite restore drill.

## Release procedure

1. GitHub CI/browser matrix passes with no production secrets.
2. Merge and deploy the exact verified SHA.
3. Verify /api/system/health and /api/system/ready.
4. Run npm run release:smoke -- providers inside the deployed app container; this excludes the external browser checks.
5. Confirm every enabled credential-dependent live provider is PASS.
6. Let Full CI run the production public-browser smoke plus the disposable-DB admin browser matrix.
7. Release Evidence automatically verifies completed Full CI and records both browser results against the deployed SHA; skipped/unverified steps cannot supply PASS.
8. Confirm Admin Release Smoke reports ready=true. If a required provider is FAIL/STALE, use its rollback path before considering the release complete.

## Security notes

Provider network targets are hard-coded, response bodies are bounded, Facebook app tokens are discarded, Google uses an invalid code and never gets a user token, CAPTCHA uses an intentionally invalid response, automatic SMTP smoke sends no mail, S3 uses a temporary random object deleted in finally, and Admin endpoints are authenticated/rate-limited/audited.

## P7 DONE criteria

P7 is complete when the evidence framework is deployed, current production-enabled providers have fresh PASS evidence, production public-browser smoke passes, GitHub admin/browser matrix is recorded against the deployed SHA, health/readiness remain green, and every provider has a documented fallback/rollback path.
