# Migration Phase 6

## Added
- Notification persistence (`Notification`) with localized rendering and read/unread APIs.
- Realtime service with authenticated Socket.IO user rooms and optional Pusher delivery.
- Pusher private-channel authentication scoped to the logged-in user.
- Telegram Bot API adapter and webhook with `/start`, `/help`, `/website`, `/play` compatibility.
- TMProxy adapter for current/new proxy and format validation.
- i18n keys for notifications, Telegram, realtime and TMProxy.
- `.env.example` and `.gitignore`.

## Improved
- Socket connections authenticate using the existing auth session; clients cannot select arbitrary user rooms.
- External integrations are optional and failures do not prevent the app from starting.
- Pusher is implemented using Node's built-in `fetch`/`crypto`, avoiding an unnecessary SDK dependency.
- Fixed language change validation so regional locale forms such as `en-US` normalize correctly.
- Removed the hard-coded JWT secret from `docker-compose.yml`.
- Added persistent Docker volume for `/app/backups`.
- Secrets can be supplied via environment variables; integration settings can also be managed through Config.

## Deployment note
- `socket.io` was added to `package.json`. The build environment used for this checkpoint could not finish downloading new npm packages, but the Dockerfile uses `npm install`, so it will install the dependency during a normal online Docker build.
- If Socket.IO is unavailable, the adapter disables itself instead of crashing the application.

## Excluded
All Banking functionality remains excluded.
