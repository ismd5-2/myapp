# Migration completeness audit

Status legend: **DONE**, **PARTIAL**, **DEFERRED**, **EXCLUDED**.

| Legacy / required capability | Status | New implementation / note |
| --- | --- | --- |
| Register/login/logout, cookie/Bearer auth | DONE | Auth service + persistent hashed AuthSession |
| API keys | DONE | Hashed ApiKey model; raw key returned only at creation |
| User roles/status/login permission/settings | DONE | User model + Admin v2 |
| Email verification/password reset | DONE | Hashed one-time AuthToken + SMTP service |
| TOTP 2FA | DONE | RFC 6238 implementation + regression vectors |
| Dynamic configuration | DONE | Typed Mongo Config + global frozen cache + Admin UI |
| vi/en localization | DONE | Shared backend/view i18n with parity check |
| CSRF | DONE | Double-submit protection for browser cookie flows |
| Legacy RSA/AES request wrapper | EXCLUDED | Replaced by HTTPS + CSRF; intentionally not migrated |
| EJS pages + AJAX navigation/history | DONE | Safe page resolver + frontend core |
| Content/section/modal compatibility | DONE | Allowlisted fragment registry + compatibility aliases |
| Maintenance mode | DONE | Dynamic config middleware; admins/health remain accessible |
| Admin users/config/cron/backup | DONE | Admin v2 + audit trail |
| Backup creation/retention | DONE | Streaming Mongo EJSON v2 export + source archive |
| Backup restore | DONE | v2-only inspect/confirmation + pre-restore checkpoint + automatic rollback attempt |
| Generic non-banking cron | DONE | Persistent CronJob with overlap protection |
| Notifications | DONE | Mongo persistence + read/unread APIs |
| Socket.IO realtime | DONE | Authenticated user rooms; frontend polling fallback |
| Pusher | DONE | Optional private-channel delivery/auth |
| Telegram | PARTIAL | Safe non-banking commands migrated; incomplete legacy business commands require product rules before migration |
| TMProxy | DONE | Optional current/new/test proxy integration |
| Analytics | DONE | Visit/visitor/session tracking + Admin API |
| Banking modules/jobs/routes | EXCLUDED | Permanently outside migration scope |
| Production deployment/rollback | DONE | aaPanel/Nginx/Docker runbook + persistent volume/rollback rules |
| End-to-end release QA | DONE | Phase 13 release gates + critical-flow E2E structural tests |

## Release status

**v1.0.0 release candidate complete.** Run `npm install`, `npm run release:check`, `npm run test:integration`, and `docker compose config` on the deployment server before first production cutover.
