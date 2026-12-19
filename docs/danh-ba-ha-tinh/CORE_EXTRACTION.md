# Danh Bạ Hà Tĩnh — Core extraction and product foundation

> Status: Phase 0 (dependency audit). Branch only; **do not merge or deploy into the existing production service**. All findings below are source-level observations, not live infrastructure verification.

## Product boundary

- Public product: **Danh Bạ Hà Tĩnh**; intended canonical domain: `https://danhbahatinh.vn` (domain provisioning not verified).
- Community service directory, not an installed addon.
- A dedicated VPS, database, storage, secrets, deployment pipeline and backup lifecycle.
- Reuse the proven Express/Node.js, MongoDB/Mongoose, user accounts, authentication, administration, email, security, audit, monitoring, SEO/PWA and CI building blocks.
- Keep **all necessary Core and Admin Dashboard capabilities**. Reorganize admin navigation if needed, but do not remove admin security, users, roles, system operations, auditing, diagnostics, backups, restore or configuration.
- Remove the **Addon system** and **Wallet system** from the destination product, including public/private APIs, UI, scheduled jobs, schema integrations, initialization, admin menus and client bundles. Do not delete data belonging to the source production application.
- No old-platform brand in any public page, email, favicon, manifest, page metadata, browser/PWA title, public documentation or user-visible strings of the destination product.

## Verified baseline

- Canonical source repository: `ismd5/myapp`, private, default branch `main`.
- Baseline commit from GitHub at audit: `04cd53c5f35562cbe1e31ffc375c37abdd8ba50d`.
- This document is the first audited step; it does **not** claim that Addons, Wallet or legacy branding have already been removed.
- The future product must be independently deployed: the source repository's existing auto-merge/production pipeline must not publish this branch.

### Direct entry points for removal

| Category | Source reference | Required follow-up |
| --- | --- | --- |
| Addon HTTP routes | `routers/index.js`: `/api/addons`, `/api/admin/addons`, `/addons`, native middleware | Replace/retire routes in destination product, preserving unrelated admin routes |
| Addon startup/shutdown | `server.js`: addon limits initialization, native initialization, stop and health reporting | Remove lifecycle and update readiness/health tests |
| Addon request parsing | `app.js`: addon body parser and food-order-specific request handling | Replace with ordinary bounded request parsing |
| Addon exported services | `services/index.js`: native addon service | Remove only after all references are eliminated |
| Addon data and security | `models/Addon*.js`, `models/UserAddon.js`, `services/addons/*`, `middleware/securityHeaders.js` | Audit all dependents, route policies, notifications, access rights, backup and retention |
| Wallet and deposit routes | `routers/index.js`: `/api/wallet`, `/api/admin/wallets`, `/api/wallet/deposits`, `/api/admin/deposits` | Retire destination product route mounts and related UI |
| Wallet services | `services/index.js`, `services/wallet.js`, `services/walletDeposits.js` | Remove dependencies in account pages, API gateway and administrative services |
| Wallet persistence | `models/Wallet.js`, `models/WalletDeposit.js`, `models/WalletTransaction.js` | Do not carry transactional data to new product; never drop source data |
| Adjacent domains | `routers/commerce.js`, `routers/affiliate.js`, `services/commerce.js`, `services/affiliate.js` | Map payment and balance dependencies before deciding what stays |

## Protected Core and Admin contracts

The following capabilities must remain operational, with regression evidence before any destructive refactor:

1. User registration/login/session management, password and account recovery, 2FA/passkeys where supported.
2. Role/permission checks, admin access and the existing administrative security rules.
3. Admin Dashboard core configuration, system/host operations, diagnostics and logging.
4. Database admin, safe import/export, backup, restore, incident/health monitoring and scheduled work that is not specific to retired features.
5. Email, system notifications, SEO, internationalization, site layout and audit logs.
6. Deployment/build/release checks and security headers, CSRF and rate limits.

Initial protected file set (not exhaustive): `models/User.js`, `routers/admin.js`, `routers/coreAdmin.js`, `routers/adminOperations.js`, `services/adminPermissions.js`, `services/backup.js`, `middleware/auth.js`, `middleware/csrf.js`, `middleware/rateLimit.js`.

## Destination application modules

Implement directly in the destination application core, **not** under `services/addons` or `examples/addons`:

- Public directory search and listing pages, searchable with and without Vietnamese diacritics.
- Categories, current and historical administrative place names, location and proximity search.
- Opening hours across midnight, temporary closures, and honest verification recency.
- Self-service listing ownership, safe contact verification and moderation.
- Public correction reports, action history and independently scoped community moderator rights.
- Spam/rate-limit protection, location/privacy consent, indexed queries and pagination.
- Admin dashboards for moderation, content quality, reports and publication status.

Suggested canonical routes (subject to router review):
- `/`: public directory home.
- `/danh-ba`: search.
- `/dia-diem/:slug`: detail.
- `/dang-dich-vu`: submission.
- `/api/directory/*`: public/read and limited submission API.
- `/api/admin/directory/*`: authorized moderation APIs.

## Decommission sequence (destination product only)

1. **P0 — Inventory:** Run `node scripts/danhba-core-inventory.js --json`; identify runtime initialization, every route, admin menu, model, scheduled task and configuration dependency.
2. **P1 — Isolated product copy:** Create an independent *private* repository and fresh database with non-production secrets. Disable all source production deploy hooks and preserve provenance, licenses and history as applicable. Never push the extraction branch through the source production pipeline.
3. **P2 — Route and startup extraction:** Remove addon/wallet mounts and lifecycle hooks from the destination application; keep Core/Admin up. Remove wallet-dependent checkout/commission flows or refactor them separately.
4. **P3 — Data and UI extraction:** Remove addon/wallet frontend menus, forms, endpoints, background tasks, models and migrations after dependency verification. Retain source data untouched.
5. **P4 — Directory Core implementation:** Add first-class directory models, queries, SSR pages and moderation, reusing existing auth, UI, notifications, SEO and security.
6. **P5 — Branding and domain:** Replace old user-visible product identifiers, PWA metadata, notification templates, SEO and links; use environment-configured canonical domain and no hard-coded production origin.
7. **P6 — Dedicated lab acceptance:** Run Fast CI plus focused integration/e2e/browser/security tests; verify backup/restore, live host smoke and alerting on the **new VPS**, then release via the new pipeline.

## Must-pass acceptance gates

- Legacy addon and wallet routes are unavailable in the **destination**; no hidden client route or admin navigation continues to expose them.
- Core/Admin dashboard, login, roles, user management, system management, database backup/restore and incident reporting still pass end-to-end tests.
- Public search works without a user account. Write APIs remain authenticated or rate-limited and moderated.
- No legacy brand appears in any public string, SEO/PWA asset or system email of the destination.
- No copied production secrets, wallet transactions, customer accounts, or database volumes.
- New database migrations are versioned, reversible where feasible, and restore-tested.
- Independent DNS, HTTPS, monitoring, backups, runtime mounts and image registry.
- CI and release checks **must not** deploy to the source production website or modify its data.

## Usage

Run the read-only inventory from the repository root:

```bash
node scripts/danhba-core-inventory.js
node scripts/danhba-core-inventory.js --json
node --test test/unit/danhba-core-inventory.test.js
```

The inventory deliberately does not delete anything. Keyword matches are an investigation queue, not a safe-to-remove list.
