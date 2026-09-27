# Migration Phase 1 - Auth foundation

Implemented from the legacy app, excluding all Banking functionality.

## Added
- `models/AuthSession.js` - persistent/revocable JWT auth sessions (separate from analytics `Session.js`)
- `models/ApiKey.js` - hashed API keys
- `services/auth.js` - register, username/email login, auth sessions, API key auth
- `middleware/token.js` - shared cookie/Bearer token extraction
- `middleware/apiKeyAuth.js` - legacy-compatible API key authentication

## Updated
- `models/User.js` - backward-compatible user fields plus username, permissions, status, settings, email verification, 2FA placeholders
- `services/user.js` - fixed incomplete cache implementation
- `services/index.js` - exports auth service
- `middleware/auth.js` - validates JWT plus persistent auth session
- `middleware/optionalAuth.js` - same session-aware optional authentication
- `middleware/index.js` - exports API key middleware
- `routers/auth.js` - username/email login, register, logout with revocation, `/me`, API-key creation

## Important
- Existing analytics `models/Session.js` is intentionally untouched.
- Banking code is not added.
- Existing users with `name`, `email`, and `passwordHash` remain compatible.
- 2FA is detected but intentionally not activated until its migration phase is complete.
- API keys are returned only when created; only SHA-256 hashes are stored.
