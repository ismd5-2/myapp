# Phase 6.1 - Architecture cleanup and debuggability

This checkpoint audits and improves the Phase 1-6 foundation without changing public API contracts.

## Improvements
- Split Express application construction into `app.js` and infrastructure startup into `server.js`.
- Added structured JSON logger (`services/logger.js`) with log levels and safe development stacks.
- Added per-request `X-Request-ID` and `req.log` context for tracing failures across middleware/services.
- Replaced ad-hoc request/error logging with the shared logger in core paths.
- Added graceful SIGTERM/SIGINT shutdown: stop cron, close realtime, stop HTTP server, disconnect MongoDB.
- Added `cron.stop()` and `realtime.close()` lifecycle methods.
- Added environment validation (`services/env.js`), including strong JWT secret checks.
- Added body-size limits and disabled Express `X-Powered-By`.
- Removed leftover home-route debug logging.
- Fixed auth middleware so database/infrastructure failures are no longer incorrectly reported as invalid JWTs.
- Frozen the global config snapshot to prevent accidental in-process mutation.
- i18n missing-key warnings now use structured logging.
- Simplified one Express 5 async route as the pattern for future router cleanup; Express 5 already forwards rejected async handlers.

## Conventions going forward
- Routers: HTTP parsing/response only; business logic belongs in services.
- Services: throw `AppError` with i18n keys for expected domain errors.
- Unexpected errors: bubble to the central error handler; do not convert them to generic auth/validation errors.
- Logging: use `services/logger` or `req.log`, never ad-hoc `console.*` in application code.
- Lifecycle services should expose `init/start` and `stop/close` when they own timers/connections.
- New UI/API messages use i18n keys; internal log event names remain stable English identifiers.
