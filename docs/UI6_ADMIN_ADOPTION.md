# UI6 — Admin component adoption

Scope: the 34 Admin views and 21 Advanced System sections currently declared in source, including Website/SEO, Users/financial Admin, Android device/automation management, Docker/System, and DB workbench/governance. UI6 consumes the UI1–UI5 foundations without changing backend APIs, grants, financial operations, provider calls or publication policies. Installed Addon runtime, User and PWA migrations remain UI7; visual/performance polish UI8 and broad release certification UI9 remain separate.

## Component dispositions

| Surface | UI6 behavior | Preserved contract |
| --- | --- | --- |
| Dynamic Admin selects | Owned Select2; native value and selectedIndex/model/option updates synchronize silently | Only user selection emits native change; no extra read/write merely from initialization or model assignment |
| Notes/descriptions | Autosize; existing maxlength fields get counters | Plain text stays plain text; no truncation or inferred formatting |
| Date/time controls | Flatpickr with calendar-local values; native date constraints checked through a same-type probe | Core Events explicitly converts local datetime to UTC using its data-ui-date contract, even after the widget changes the DOM input type |
| Forms | FormValidation plus existing native constraints, including unnamed and dynamically inserted controls | One trusted-submit replay, original submitter, CSRF, recent-auth, cancellation and business controller ownership |
| Role CSV | Feature Flag roles use explicit CSV Tagify | The unchanged controller trims/splits into the same roles array; disabled/readonly state and async edit values synchronize; live tags flush synchronously before validation/submit/teardown |
| Password change | Advisory KTPasswordMeter and labeled visibility control | Existing required/minimum-length/backend policy; never a meter on API tokens or current-password challenges |
| Images | Website logo and ICO/PWA favicon use owned preview, Save/Cancel and pending/retry controls | No upload on selection/cancel. Existing logo2MiB/ICO512KiB limits, PWA192/512/180 conversion, API payload and cache version update |
| Files | Selection-only Dropzone for installer ZIP, automation script/package, import/export JSON; Layout assets retain UI5 multi-file handling | Existing inspect/validate/confirm/apply flow, endpoint/CSRF, per-kind limits and native fallback. The transient one-shot Layout OS JSON picker remains a native import dialog |
| Copy | Android OCR/diagnostics consume App.copyText | User-initiated copy, native/vendor fallback and no departed feedback; unavailable/redacted stored secrets are never invented or copied |
| Navigation | Website/Layout use semantic Metronic Nav Tabs. Core/DB tablists gain roving focus, Home/End/arrow keys, Enter/Space activation and linked panels | Existing deep links, grants and source/draft state retained. Long navigation strips scroll within their own width |
| Tables | Existing UI3 one-owner remoteTable/infinite80% and static/bounded snapshot dispositions retained | No second pager/DataTable on a remote table; no artificial cursors on fixed settings or bounded snapshots |

## Boundary and lifetime

`ui-admin.js` is a retained shell script. `[data-admin-root]` explicitly opts the Admin surface into native-compatible adapters. A scoped MutationObserver prepares added controls and releases removed fragments; it is disconnected on departure. `App.ui.unmount(panel)` runs before Admin view disposal. Awaited late Core/Addon cleanup functions are disposed immediately rather than retained after their view has left.

Controls with `[data-ui-native]`, existing external plugin owners, multi/size selects, code textareas with `font-monospace`, readonly outputs and explicit rich fields are not inferred as general widgets. There is no automatic Tagify, mask, currency/phone formatting, rich conversion or credential copying. Existing JSON/EJSON/HTML/CSS/JS/HTTP source editing remains source editing.

Website settings panes use `[data-ui-inactive]` plus unmount on hiding and `App.adminUI.refresh(pane)` on activation. The shared registry skips inactive subtrees during global hydrate/resume as well. Native values remain in the DOM; pending validation cannot replay from a departed/hidden owner. Select2 property descriptors, vendor instances, observers and listeners restore on teardown. Image reads, favicon object URLs/decoders and selected file ownership are released; requests already submitted retain existing server completion/unknown-result semantics.

`App.adminUI.refresh(element)` prepares a known active Admin fragment immediately; ordinary async DOM additions are observed automatically. `data-ui-native` is the opt-out for a module with a specialized widget contract. Call unmount before replacing a custom fragment even though the observer also cleans detached nodes.

## Evidence and limits

[UI6_ADMIN_INVENTORY.json](UI6_ADMIN_INVENTORY.json) records all 34 view mappings,21 Core sections, 7 nested DB modes and 55 first-party Admin dependency files with hashes and line evidence. Reproduce source evidence with `node scripts/ui6-admin-inventory.js --write`; it is not runtime acceptance and is dated release evidence rather than a live catalogue of installed Addons.

- Actual application read matrix: vi/en ×light/dark ×320/390/1280 across every declared Admin/Core view and Website subpane. Assert retained single script, owned selects, source fidelity, no overflow, no page/component error and no automatic Admin mutation. Host/update/provider snapshots are controlled or unavailable; no real deploy, backup, SSH session, payment, provider message or Android device operation is started.
- Actual workflow fixtures: unnamed password validation and meter, role serialization into the exact PUT body/CSRF, disabled Tagify, DB query/index/advisor/governance navigation, local HCM datetime→UTC event query, delayed ZIP inspect/departure with no install, invalid form blocking/double-submit suppression, explicit logo/ICO Save/Cancel, PWA PNG payload and delegated-reader controls. Mutation transports are intercepted, never issued to the backend; the fixture only seeds its own accounts/documents/flag.
- Component matrix:12 combinations including silent programmatic Select2 sync, dynamic unnamed constraints, native-backed date min/invalid checks, inactive/resume ownership and20 removal/re-entry cycles. UI4/UI5 and existing authentication/automation/governance browser regressions remain additional gates.
- Disposable loopback Mongo/app_ci_ui6_admin and app_ci_ui6_workflows only; CI starts its own replica. Production does not receive fixtures. No Full CI or physical-phone acceptance is claimed. Exact local/head CI/main/deploy/SHA/provider/asset evidence is recorded in the UI6 PR.

The browser test theme bootstrap intentionally runs only in the top frame; sandboxed email/source previews cannot access localStorage and must not receive a test-only theme initializer. Error assertions remain enabled.

Rollback through the existing release pipeline to the prior image/SHA. There is no migration, dependency or environment change. Completing UI6 does not start UI7 automatically.

The existing Automation package test scrolls its row button to the center before a real pointer click: after the taller file picker, Chromium considered the row visible at y810 beneath the fixed mobile bottom navigation and clicked the Admin navigation instead. The workflow assertions and actual pointer actions remain intact.

Credential Browser retains its saved-state assertions and additionally awaits the actual successful settings PUT before checking the server configuration. Local checkbox state plus an idle button can be true before the next-task validated submit begins; that is not evidence of a completed write.
