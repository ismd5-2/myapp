# In-app notifications and Web Push

Open the header bell or the Notifications tab in the mobile footer. All and
Unread share a search field and five category filters. Trash has its own list.
The badge always counts all unread notifications visible to the signed-in user.
Opening a row marks it read and follows its same-site link, if present. Use the
envelope to change read status without following the link. Read all applies to
the entire inbox and is hidden during search, category filtering and in Trash.
The gear opens channel preferences at `/profile?tab=notifications`.

`GET /api/notifications/inbox` accepts an optional `q` of up to 100 characters.
It matches literal, case-insensitive text in stored titles and messages and
localized core notification templates. It excludes hidden login approval text.
Search runs before cursor pagination and combines with `category` and `unread=1`.
The list loads older pages on scroll. Retry repeats the failed request.
`PATCH /api/notifications/:id/read` and `PATCH /api/notifications/:id/unread`
use the same owner and visibility checks. Read changes invalidate the user's
inbox via Socket.IO. The client also refreshes on reconnect and visibility changes.

Admins use the Notifications tab to search for and select one account, then send a
title, message and optional same-site path. The message is persisted before delivery.
Sending requires administrator authentication and CSRF protection, is rate limited,
and is recorded in the admin audit log. This release does not send broadcasts.

Web Push is opt-in through the bell panel. It requires HTTPS, browser support and
notification permission. The deployed website address must be a valid HTTPS
site_url setting or APP_URL environment variable. VAPID keys are generated once,
stored in MongoDB, and the private key is encrypted using the existing
TOTP_ENCRYPTION_KEY. Keep that encryption key and the database when redeploying.
There is no extra push-provider account or manual VAPID key generation.

Subscriptions are bound to the current authentication session. Delivery checks
session expiration, revocation, the user's active session and account status.
After logout/session replacement, no new pushes are submitted for the stale
session; an already submitted packet can still arrive (TTL 60 seconds).
Pushes may display the title and message on the lock screen, depending on OS
settings. Clicking opens the authenticated inbox.
After a new login, enable push again. Disabling removes all bindings for the
current session and unsubscribes the current browser. Revoked endpoints are
removed on delivery; subscriptions also expire via a MongoDB TTL index.

A push-provider acceptance is not proof a phone displayed the alert. Browser/OS
settings and connectivity affect delivery. Failed pushes are logged, and the inbox
message remains accessible. No automatic retries or guaranteed delivery are claimed.
Supported endpoint hosts are explicitly limited to Chrome/FCM, Firefox, Apple and
Windows push providers; other providers need review before being added.

Tests mock web-push and do not send any live notification. CI verifies ownership,
admin/CSRF guards, key persistence, invalid URLs, session replacement, expired
subscriptions, pagination/read state and durable inbox content on provider failures.

Manual device validation:
1. Sign in on HTTPS, open the bell, press Enable push, grant permission.
2. In Admin, select a test account and explicitly send a notification.
3. Verify the inbox while open and OS notification while the PWA is closed.
4. Open the push, read the message, and verify the unread badge updates.
5. Disable push, or log in elsewhere, then verify new pushes stop for the old session.

The service worker continues to cache only the generic offline page.
