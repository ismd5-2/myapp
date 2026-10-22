# UI0 — Browser acceptance (fixture isolated on VPS2)

> **Cập nhật phạm vi/chốt UI0:** xem [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md). UI0 audit đã hoàn tất; phần kiểm thử điện thoại còn lại bỏ qua theo yêu cầu người dùng. Nội dung dưới đây giữ kết quả và giới hạn tại thời điểm kiểm tra, không phải trạng thái mở/đóng UI0 hiện hành.

**Test date:** 22/10/2026 (Asia/Bangkok). **Source:** branch `docs/ui0-metronic-audit-20261022` based on `main@22dc85c9`. Test infrastructure: VPS2 `quangit02`, Chromium, disposable localhost-bound MongoDB, dummy JWT and temporary Admin user. **Không phải production evidence.**

## Test command

Run with a disposable MongoDB listening on 127.0.0.1:27017 under a separate test database and an ephemeral test secret:

```bash
MONGO_URI=mongodb://127.0.0.1:27017/app_ci \
JWT_SECRET=your-local-fixture-only-secret \
node --test test/browser/ui0-metronic-matrix.browser.test.js
```

The database name is `app_ci_ui0_metronic_matrix`; the test wipes this isolated database before and after execution. Do **not** point this at real production Mongo. `UI0_SCREENSHOT_DIR` and `UI0_EVIDENCE_FILE` may be set to write local evidence outside the repo.

## Matrix results

| Width | Language | Theme | Admin tab | Result |
| ---: | --- | --- | --- | --- |
| 320 | vi | light | Users | PASS |
| 390 | en | dark | SEO | PASS |
| 390 | vi | light | Users | PASS |
| 1280 | en | light | Website | PASS |
| 1280 | vi | dark | Users | PASS |

- All cases: `/plugins/global/plugins.bundle.js` loaded; document language/theme and tab deep-link matched; no horizontal document overflow; no unexpected exceptions beyond sandbox-iframe storage messages.
- Metronic runtime globals actually present: `KTMenu`, `KTDrawer`, `KTComponents`, `Swal`, jQuery, Select2, Autosize, Flatpickr, Dropzone, ClipboardJS; `App.infiniteTable` present.
- DataTables global **not loaded** on these screens; repo contains `/plugins/custom/datatables/datatables.bundle.js`. Its initialization must remain **on demand** (UI3), not blindly global.
- Existing tests: `test/browser/page-loader-modes.browser.test.js` PASS 6 viewport/mode combos at 320/390/1280; `test/browser/admin-modularization.test.js` PASS with isolated session for lazy Admin module loading, grants and mobile deep-link.
- The fixture sometimes generates sandbox iframe `localStorage` SecurityError messages. The new test counts these separately and still fails on any other exception; investigate the iframe origin/interaction during future visual QA. This is not proof of a production defect.

## Remaining gaps (not hidden)

- Browser screenshot review is automated capture only; human visual comparison of all routes, Addons installed in production and accessibility keyboard/focus coverage are **not complete**.
- Actual production runtime plugin versions and production-only Addon UI are **not yet verified**.
- Detailed route→view→component→data API matrix still requires completion (especially all 35 source candidates and Issue #104).
- No changes have been deployed to production as part of UI0. No Full CI.

**Acceptance interpretation:** static inventory + representative isolated runtime smoke are complete; **full UI0 acceptance remains pending** until remaining checks are signed off. These results provide a safe baseline for a small UI1 proof of concept only after the owner authorizes moving on.
