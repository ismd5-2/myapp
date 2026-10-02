# v1.1.0 - Legacy Frontend Migration

The visual source of truth is `first_app.zip`, especially `views/themes/default/container.ejs`.
The backend source of truth remains v1.0.0.

## Migrated
- Metronic container/header/sidebar/footer shell and responsive behavior.
- Required global CSS/JS/font bundles from the old frontend.
- Current Home/Profile/Settings/Admin routes inside the legacy navigation visual language.
- Current notifications, language switcher and theme switcher.
- Metronic-styled Login and Register pages connected to the current Auth API.

## Preserved from the new application
- HttpOnly auth cookie, CSRF, API response conventions and i18n architecture.
- Current Auth/2FA/Settings/Admin/Backup/Cron/Notification backend.
- AJAX navigation and event-delegated frontend modules.

## Explicit exclusions
Banking, legacy RSA/AES transport crypto, MySQL/Sequelize backend, legacy JWT/localStorage auth and demo-only Metronic navigation are not migrated.

Banking scope update (2026-10-03): the repository owner authorized Banking as an optional addon through API/connectors for Techcombank, MB and Vietcombank. Core still excludes banking implementation and legacy transport crypto. See `BANKING_ADDON.md` for core 1.12.2 and addon 1.0.0.
