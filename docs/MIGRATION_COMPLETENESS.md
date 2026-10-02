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
| Admin users/config/cron/backup | PARTIAL | Admin UI and APIs exist; browser verification of mutating flows and restore against a disposable database remains |
| Backup creation/retention | DONE | Streaming Mongo EJSON v2 export + source archive |
| Backup restore | DONE | v2-only inspect/confirmation + pre-restore checkpoint + automatic rollback attempt |
| Generic non-banking cron | DONE | Persistent CronJob with overlap protection |
| Notifications | DONE | Mongo persistence + read/unread APIs |
| Socket.IO realtime | DONE | Authenticated user rooms; frontend polling fallback |
| Pusher | DONE | Optional private-channel delivery/auth |
| Telegram | PARTIAL | Safe non-banking commands migrated; incomplete legacy business commands require product rules before migration |
| TMProxy | DONE | Optional current/new/test proxy integration |
| Analytics | DONE | Visit/visitor/session tracking + Admin API |
| Banking modules/jobs/routes | DONE (addon workflows) | User-authorized Banking 1.0.0 on core 1.12.2: isolated Techcombank/MB/Vietcombank connector workflows; no legacy private API or data import. Live bank connector verification remains. See BANKING_ADDON.md. |
| Production deployment/rollback | DONE | aaPanel/Nginx/Docker runbook + persistent volume/rollback rules |
| End-to-end release QA | PARTIAL | CI checks HTTP health/auth pages/guards and structural flows; full database and browser journeys remain |

## Release status

**Release validation in progress.** CI runs static, unit, structural and HTTP smoke checks. Before production cutover, verify Admin mutations, backup restore/rollback and authentication journeys against a disposable MongoDB instance in a browser, then run `docker compose config` on the deployment server.
