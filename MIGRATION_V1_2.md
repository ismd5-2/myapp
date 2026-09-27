# v1.2.0 - Canonical Legacy Frontend

The frontend tree from `first_app.zip` is now canonical.

- `views/themes/default/**`: legacy structure and filenames preserved.
- `public/**`: legacy structure and filenames preserved.
- New-app frontend trees (`views/pages`, `views/layouts`, `views/sections`, `views/legacy`, `public/assets/js`) are removed.
- `views/themes/default/container.ejs` is the active application shell.
- `public/js/scripts.js` keeps its legacy path but is a compatibility adapter for the current HttpOnly-cookie/CSRF/API/realtime backend.
- Legacy RSA/AES request crypto is not restored.
- Banking routes/modules are not restored. The legacy banking view path remains only as an inert unavailable-feature placeholder so the legacy path manifest remains complete.
- Legacy EJS receives compatibility presentation locals (`systemData`, `i18n`) from the new view service while translations are provided by the current vi/en i18n service.
