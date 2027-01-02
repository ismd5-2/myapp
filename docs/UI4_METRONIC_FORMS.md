# UI4 — reusable Metronic 8.2.1 form components

UI4 delivers the form/input foundation defined in the original UI0 roadmap. UI5 covers uploads/feedback/copy/editors; UI6 covers broad Admin adoption. Android native UI is separate. The original roadmap in UI0 PR #157 runs UI0–UI9; a conversational count ending at UI6 was incorrect.

## Ownership and use

Load `/js/ui-forms.js` once after scripts.js and ui-components.js. All adapters use the existing App.ui lifecycle, with explicit attributes; no blanket conversion of arbitrary financial, telephone, code or provider fields.

| Attribute | Contract |
| --- | --- |
| `textarea[data-ui-autosize]` | Bundled Autosize, update after reveal/reset, destroy on departure |
| `[data-ui-maxlength][maxlength]` | Bundled Bootstrap Maxlength, numeric counter; native length contract unchanged |
| `select[data-ui-select="search"]` | Bundled Select2 with search; any other value hides search. Native select/FormData values retained; modal-owned dropdown |
| `input[data-ui-date="date\|datetime\|time"]` | Flatpickr; values YYYY-MM-DD, YYYY-MM-DDTHH:mm or HH:mm; browser-local calendar, no UTC conversion; min/max retained |
| `input[data-ui-mask="digits\|ipv4"]` | Explicit Inputmask contracts only; never infer telephone/currency formats |
| `input[data-ui-tags="csv\|json"]` | Tagify; opt into the backend's existing serialization contract, CSV or JSON tag array |
| `[data-ui-password-meter]` | KTPasswordMeter children use normal data-kt-password-meter-control markup; strength is advice, never a new password policy |
| `form[data-ui-validate]` | FormValidation with existing HTML constraints and optional data-ui-match="otherFieldName"; native fallback if the plugin is absent |

Call `App.forms.mount(fragment)` after adding async controls, and `App.forms.unmount(fragment)` **before** replacing/removing them. Existing App.hydrateFragment and page navigation call the shared registry. Modal shown/hidden events mount/unmount descendants. Show the same modal again to remount; destroy/detach custom dialogs through the same owner. Do not combine UI4 attributes with another module's plugin initialization. Pre-existing Select2/Flatpickr/Inputmask/Tagify/KT instances are left to their original owner.

Registration and profile-name forms are the initial real integrations. This stage does not claim all Admin form migrations (UI6), all installed Addon forms (UI7), production customer-data writes, or real-phone acceptance. Login/2FA/approval forms retain their existing conditional authentication flows.

## Select2 inside a label

A label can wrap both the original select and the selection rendered by Select2. A click on that selection would also activate the hidden select through the label. The shared adapter cancels the click's default action only when the wrapping label targets that select. Select2 still handles the gesture and the original select still supplies the form value. Separate labels, native controls and externally managed instances keep their own behavior.

The UI6 Admin and UI7 User/Addon browser suites exercise real clicks on wrapped controls, including pointer selection, keyboard selection and a single change notification.

## Validation and submission

The form owner remains responsible for API calls, permissions, CSRF, recent authentication, request idempotency and network busy state. UI4 blocks invalid submits, focuses the invalid field (or Select2 selection), renders translated field feedback linked with aria-describedby, then replays one valid requestSubmit with the original submitter. Trusted click submission is replayed in the next browser task (Chromium ignores reentrant requestSubmit within its current submission algorithm). Pending validation prevents duplicate replay; reset, edits and departure/hidden modal invalidate late replay. No endpoint or backend policy changes. Existing descriptions/invalid styles/noValidate are restored at teardown. Do not call form.submit() to bypass validation. App.forms.validate(form) is available to explicit module handlers.

Register required/confirmation/email semantics mirror existing server checks. No minimum-strength rejection or automatic provider request is introduced. Counters do not truncate strings programmatically. Tag serialization and date formats must be explicitly matched to the consuming API.

Bootstrap Maxlength 1.x has no destroy API: adapter-scoped jQuery namespaces cover its resize/focus/input and delayed textarea mouseup bindings; unrelated handlers survive. Password Meter's bundled destroy only clears its registry: the adapter also releases the listeners installed by its own constructor. No vendor bundle was edited.

## Localization and fallback

vi/en strings live under ui_forms and are selected by the page-scoped i18n service, including retained AJAX shell scope. Flatpickr gets a per-instance locale; no global locale/default mutation. Dates have calendar-local semantics even around UTC day boundaries. Missing optional plugins leave native fields usable; native constraint validation remains available. No plugin CDN or additional dependency is introduced.

## Validation evidence (2026-10-26)

- Actual bundled vendor assets in Chromium: 12 combinations (vi/en × light/dark × 320/390/1280), 20 lifecycle cycles each.
- Covers validation/focus/descriptions, mismatch, original submitter/CSRF, double-submit suppression, Autosize, Maxlength listener cleanup, select value and modal parent, local datetime/reset, mask, tag serialization, password score, reveal/hidden lifecycle, foreign plugin ownership, fallback, and overflow.
- Real app fixture: dedicated Mongo replica ui4-forms, loopback 37219, app_ci_ui4 with directConnection=true. Registration requests are intercepted with a controlled error after recording payload/CSRF; no account/provider action. Profile/AJAX acceptance stays in this disposable fixture.
- Page-scoped i18n regression: 11/11 PASS. Local Fast CI: 73/73 PASS, 0 failed, 0 skipped; syntax/Prettier/static/guide/release-hygiene checks PASS. Exact-head GitHub and PR/deploy/runtime evidence are recorded in the release PR.
- No Full CI or physical-device test.

Commands:

```sh
node --test test/browser/ui4-form-components.browser.test.js
NODE_ENV=test CACHE_DRIVER=memory REALTIME_CLUSTER_MODE=off \
MONGO_URI='mongodb://127.0.0.1:37219/app_ci_ui4?directConnection=true' \
JWT_SECRET=<test-only> node --test test/browser/ui4-real-forms.browser.test.js
```

Rollback through the existing release pipeline to the previous main SHA/image. No migration, new environment variable, public port or data transformation is required.

Credential Browser CI includes the UI4 actual-vendor matrix and triggers on ui-forms.js changes. The existing login-methods test retains the real pointer click, actual fixture registration, CAPTCHA action and redirect assertions.

Inputmask reset lifecycle: remove only this instance's native form-reset callbacks and replace them with a cancellable owner callback. This fixes the vendor deferred reset reading inputmask.opts after remove(). The matrix resets and immediately unmounts in each of its 20 cycles.

## UI6 adoption

The explicitly opted-in Admin boundary now prepares native-compatible controls and cleans detached fragments; see [UI6_ADMIN_ADOPTION.md](UI6_ADMIN_ADOPTION.md). Specialized code/mask/tag/credential contracts are not inferred. Select2 updates from model value/selectedIndex/option changes without invoking business change handlers. Form validation includes unnamed and subsequently added controls. Flatpickr text inputs retain the original date/time min/max/step/required rules through a native input probe; controllers that serialize by input type must also recognize data-ui-date. Hidden data-ui-inactive panes are excluded from global mount/resume.
