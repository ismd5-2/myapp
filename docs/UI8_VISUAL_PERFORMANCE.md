# UI8 — visual and performance work

Baseline: main/production `254b5a58247cdc29a7252a22ad3d4081c6ed5979`. UI8 is before UI7 by owner request; User/PWA/installed Addon migration remains UI7 and will need a fresh visual/performance review after migration. Android native is separate.

- Remove a later desktop grid override that forced two skeleton columns at narrow widths. The grid uses one column below 576px and two from 576px. Existing light/dark tokens and reduced-motion shimmer remain.
- Give keyboard-focused content controls a visible Metronic primary outline; vendor button CSS uses important outline reset, so the keyboard-only override also requires important. Pointer-only interactions do not show this outline.
- Analytics chart initializes with the effective theme, follows subsequent theme changes and disables chart animation for users requesting reduced motion. Its theme observer is disconnected before chart destruction and on Admin departure. Existing live data and table owners stay intact.
- Use bundled solid KeenIcons with decorative accessibility markers for Analytics KPI, Users KPI/search and Website loader choices. Existing labels and actions retain their meaning.
- Version shared custom CSS by release SHA on login, registration and password recovery, matching the existing main shell cache-key behavior.

UI8 browser regression uses actual bundled Metronic styles and tests 320/390/768/1280, light/dark and reduced/no-preference motion (16 combinations), keyboard focus and screenshots. The analytics test runs the actual Admin application on an isolated database, checks chart theme transitions and cleanup, reduced-motion configuration and glyph availability. It logs resource count, encoded bytes and first-contentful-paint as an environment-specific baseline, not a production speed guarantee. The UI6 Admin/Core matrix supplies 12 vi/en × light/dark × viewport combinations and unchanged User/Website workflow coverage. CI and runtime SHA evidence belongs to the PR.

Existing legacy font icons, shipped vendor bundles and existing user/addon screens were not globally rewritten; conversion must be assessed in UI7. Browser testing is not a physical-phone audit. No Full CI without explicit request.
