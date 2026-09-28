# In-app notifications and Web Push

Signed-in users open the bell in the header to see their own notifications, unread
count, older pages and read controls. New events refresh via the existing Socket.IO
connection, with refresh when visible and polling as a fallback.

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
To avoid exposing private content on a lock screen, pushes contain a generic
message. Clicking opens the authenticated inbox. Full content stays in the app.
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
