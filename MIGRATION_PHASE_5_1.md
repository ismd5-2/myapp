# Phase 5.1 - i18n normalization

## Goals
- Remove fixed Vietnamese/English user-facing responses from backend services and views.
- Keep Vietnamese (`vi`) as the default language and English (`en`) as supported fallback.
- Make API, SSR pages, AJAX pages, sections and modals use the same translation layer.

## Improvements
- Added `services/appError.js`: services throw stable i18n keys instead of translated sentences.
- Hardened `services/i18n.js`:
  - locale normalization (`vi-VN` -> `vi`, `en-US` -> `en`)
  - cookie then Accept-Language detection
  - interpolation with `{{variable}}`
  - controlled fallback
  - startup parity validation: `vi.json` and `en.json` must contain the same leaf keys
  - missing-key warning outside production
- i18n middleware now runs before response helpers.
- Error handler maps Mongoose validation/cast/duplicate errors to safe translated responses instead of exposing raw internal messages.
- Config/Auth/Fragment/View/CSRF/Email/TOTP service errors now use i18n keys.
- Removed obsolete empty `app_lang_*` keys and obsolete AES/RSA-era translation keys that are not part of the new architecture.
- Converted current login, forgot/reset password, verify email, settings, profile, security, admin, 404/500, navigation and test modal UI strings to translations.
- Page `<title>` values are resolved per request language.

## Conventions going forward
- HTTP/router response: `res.apiError(400, "domain.key", vars)` / `res.apiSuccess(data, 200, "domain.key", vars)`.
- Service/domain failure: `throw new AppError(status, "domain.key", vars)`.
- View: `<%= t("domain.key", vars) %>`.
- Non-HTTP jobs (Cron/Telegram/Socket/etc.): call `i18n.translate(lang, key, vars)` explicitly when a human-facing message is required.
- Never use translated text as a programmatic status or database enum. Keep stable machine codes (`active`, `failed`, etc.) and translate only when rendering.
