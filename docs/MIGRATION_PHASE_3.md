# Migration Phase 3

Pages / Content / Section / Modal / AJAX navigation.

## Implemented
- Kept server-rendered EJS pages with AJAX partial page navigation.
- Preserved browser History API back/forward behavior.
- Added safe view resolver; no arbitrary EJS path construction from request input.
- Added fragment registry/allowlist for sections and modals.
- Added `/api/fragments/section/:type/:action` and `/api/fragments/modal/:type/:action` GET endpoints.
- Added POST compatibility endpoints `/api/fragments/section` and `/api/fragments/modal` for old-style calls/payloads.
- Added frontend `QuangIT.loadSection()` and `QuangIT.loadModal()`.
- Added legacy aliases `App.loadPage`, `App.loadHtml`, `App.loadModal` to ease migration of old views.
- Dynamic modals are mounted in `#app-modal-host` and removed after close.
- Fragment POSTs use Phase 2 CSRF protection through `apiFetch`.
- Added initial account profile/security section registry and test modal.
- Removed debug logging from the home route.
- Banking remains excluded.

## Design improvement over old app
The old app constructed view names from client-provided `type/page/action`. Phase 3 uses an explicit registry mapping `(type, action)` to a known view and optional data loader/auth requirement.
