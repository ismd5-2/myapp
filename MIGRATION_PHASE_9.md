# Migration Phase 9 — Frontend Architecture & Realtime UX

## Goals
- Keep backend/API contracts stable.
- Make AJAX-loaded pages reliable without executing inline scripts.
- Centralize HTTP/CSRF/error/loading behavior.
- Add a resilient notification center with Socket.IO + polling fallback.

## Changes
- Rewrote `public/assets/js/app.js` as the small frontend core: navigation, API request, CSRF, fragments, modal, compatibility aliases and lifecycle events.
- Added event-delegated `forms.js`, `settings.js`, and `security.js`.
- Removed inline scripts from Login, Forgot/Reset Password, Verify Email, Settings and Security views.
- Added `notifications.js`: initial API load, unread badge, mark-read/read-all, Socket.IO realtime and 30s polling fallback.
- Socket.IO browser client is now served by the existing Socket.IO server (`serveClient: true`).
- Added frontend regression tests. AJAX navigation deliberately does not execute arbitrary scripts from returned HTML.

## Compatibility
Legacy `App.loadPage`, `App.loadHtml`, `App.loadModal`, `App.postData`, `App.getData`, and `App.fetch` remain available.

## Deferred
The Admin page still contains its existing page-specific renderer. It is intentionally left stable in this phase rather than mixing a large admin redesign into the frontend-core refactor; it can be split into an admin module when Admin CRUD UX is expanded.
