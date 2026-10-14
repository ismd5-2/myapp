<!-- N3–N7 approval/merge batch: PR #52–#56, owner approval 2026-10-15; runtime evidence is tracked separately. -->
# Roadmap N1–N8: Chuẩn hóa điều hướng toàn bộ QuangIT

**Ngày lập:** 2026-10-14 · **Trạng thái:** N3–N7 DEPLOYED; N8 PR_REVIEW / DEVICE_PENDING · **Repository:** [isbase64/myapp](https://github.com/isbase64/myapp) · **Codex Epic:** [#40](https://github.com/isbase64/myapp/issues/40)

> Đây là **kế hoạch** và hướng dẫn Codex, chưa phải xác nhận đã triển khai. Mỗi bước phải có PR, test, CI và nghiệm thu riêng. Không gộp cả N1–N8 trong một PR lớn.

## Vì sao cần chuẩn hóa?

QuangIT đã có router `App.navigate()/App.loadPage()` từ PR #35. Tuy nhiên trang chủ `/` hiện có thể được addon **Personal Profile** render bằng standalone HTML shell, không tự tải `scripts.js` và không có `#kt_app_content_container`. Ngoài ra hệ thống có các nhóm CSP `protected` / `profile` / `appearance`.

**Nguyên tắc thiết kế:** dùng AJAX khi same-origin, cùng shell/CSP tương thích và server trả HTML fragment hợp lệ; giữ native navigation khi không tương thích (CSP/layout khác, auth/OAuth, tải file, API, redirect hoặc trang độc lập). Không dùng `innerHTML` chéo scope hoặc giảm bảo mật để giả lập SPA "100%".

## Tổng quan và Issue cho Codex

| Phần   | Nội dung                                                 | GitHub Issue                                       | Điều kiện bắt đầu | Tình trạng |
| ------ | -------------------------------------------------------- | -------------------------------------------------- | ----------------- | ---------- |
| **N1** | Kiểm kê route, layout, CSP, auth và điểm điều hướng      | [#41](https://github.com/isbase64/myapp/issues/41) | Không             | VERIFIED   |
| **N2** | Hợp đồng backend HTML fragment, title, scope, redirect   | [#42](https://github.com/isbase64/myapp/issues/42) | N1                | DEPLOYED   |
| **N3** | Router chung App.navigate/loadPage, history và lifecycle | [#43](https://github.com/isbase64/myapp/issues/43) | N1 + N2           | DEPLOYED  |
| **N4** | Protected: Admin/Mobile/Wallet/Shop/Cart/Affiliate       | [#44](https://github.com/isbase64/myapp/issues/44) | N3                | DEPLOYED    |
| **N5** | Profile/Public và addon Personal Profile standalone      | [#45](https://github.com/isbase64/myapp/issues/45) | N3                | DEPLOYED    |
| **N6** | Tự onboarding addons vào navigation contract             | [#46](https://github.com/isbase64/myapp/issues/46) | N2 + N3 + N5      | DEPLOYED    |
| **N7** | Chuyển layout/CSP an toàn, UX và native fallback         | [#47](https://github.com/isbase64/myapp/issues/47) | N4 + N5 + N6      | DEPLOYED    |
| **N8** | QA, staging, production smoke, giám sát và rollback      | [#48](https://github.com/isbase64/myapp/issues/48) | N1–N7 nghiệm thu  | PR_REVIEW    |

```text
N1 (#41) → N2 (#42) → N3 (#43) ┬→ N4 (#44) ─────┐
                                 └→ N5 (#45) ─┬──┤
N2 + N3 + N5 ───────────────────→ N6 (#46) ─┘  │
N4 + N5 + N6 ────────────────────────────────→ N7 (#47) → N8 (#48)
```

N8 có thể chuẩn bị tiêu chí/test sớm để N3–N7 dùng lại, nhưng chỉ đóng sau nghiệm thu các bước phụ thuộc.

---

## N1 — Kiểm kê routes và phân loại điều hướng

**Issue:** [#41](https://github.com/isbase64/myapp/issues/41). **Không thay đổi hành vi runtime ở N1.**

Kiểm tra các route tại `routers/index.js`, `routers/pages.js`, Admin/API, addon route loader, `services/view.js`, frontend JS và các EJS Public/Protected/Profile. Đối với từng route ghi method/path, quyền truy cập, shell/layout, CSP scope, output (full HTML/fragment/JSON), các link gọi tới và kết quả khi dùng `App.navigate`.

Đặc biệt kiểm tra trang `/` với Personal Profile, `/app`, `/admin`, `/profile`, `/addons/*`, cùng exception `/auth/*`, `/api/*`, static/download và ngoại origin. Ghi chính xác cặp đường dẫn người dùng thấy reload, không kết luận chỉ từ source.

**Đầu ra/DoD:** inventory dạng bảng có thể tái sử dụng trong test; bản đồ CSP+shell; danh sách blocker, những thứ đã có từ PR #35 và acceptance matrix cho N2–N8. Có evidence từ code/runtime, không đổi production.

## N2 — Chuẩn hóa backend fragment contract

**Issue:** [#42](https://github.com/isbase64/myapp/issues/42). **Phụ thuộc:** N1.

Thống nhất `X-Requested-Page: ajax`, `Content-Type: text/html`, encoded title, metadata scope/layout cần thiết, SSR fragment, canonical/redirect và behavior 401/403/404/maintenance. Mọi route cần hỗ trợ full HTML cho truy cập trực tiếp và fragment khi compatible. Chỉ làm ở render helpers tập trung, tránh `require` phân tán.

**Đầu ra/DoD:** tài liệu contract (request/response/status/headers), route matrix và HTTP regression bảo vệ permission, CSP, SEO và page errors; auth/API/static/download/OAuth không bị biến thành fragment.

## N3 — Củng cố router frontend dùng chung

**Issue:** [#43](https://github.com/isbase64/myapp/issues/43). **Phụ thuộc:** N1+N2.

Tiếp tục sử dụng `public/js/scripts.js` thay vì viết router mới. Chuẩn hóa delegated clicks, `App.navigate()`, Back/Forward, query/hash, anchor/focus/scroll, menu active, title và keyboard modifiers. Abort/cancel request cũ, cleanup lifecycle khi hydrate, ngăn double sockets/handlers, fallback native khi redirect/CSP/non-HTML. Tích hợp existing Metronic `.page-loader` theo cài đặt Website.

**Đầu ra/DoD:** unit + Chromium regressions (redirect/auth, stale request, history, loading, server error), mobile 320/390 và desktop 1280 vi/en, dark/light. Không tràn, không trắng trang, không mất shell trong same-layout.

## N4 — Protected: Admin, Mobile và nghiệp vụ

**Issue:** [#44](https://github.com/isbase64/myapp/issues/44). **Phụ thuộc:** N3.

Xác minh Admin → Thống kê/Người dùng/Website/SEO/Hệ thống nâng cao, Mobile tabs và `/app`, wallet, shop, cart, affiliate, addons quản lý. Giữ header/sidebar/footer Metronic, safe area, theme, i18n, dropdown ngôn ngữ và tab active. Dọn JS event, timers, charts, sockets khi chuyển trang, giữ bảo vệ form chưa lưu và permission/financial workflows.

**Đầu ra/DoD:** các luồng Protected nhận đúng fragment, Back/Forward/deep link/refresh chuẩn, tránh reload shell không cần thiết. Các ngoại lệ hard reload phải có lý do và test. Không sửa nghiệp vụ ví/hệ thống tiền.

## N5 — Profile và Public/Personal Profile

**Issue:** [#45](https://github.com/isbase64/myapp/issues/45). **Phụ thuộc:** N3.

Khắc phục khác biệt giữa Profile, Public/home và Personal Profile standalone. Cân nhắc bootstrap navigation tối thiểu cho trang cùng shell/CSP, **không ép** một addon standalone vào Metronic bằng `innerHTML` chéo scope. Với trang khác shell, dùng native fallback; giữ SEO, CSS/JS/owner authorization, guest và login redirect.

**Đầu ra/DoD:** bằng chứng hoạt động khi điều hướng `/ ↔ /app ↔ /profile` và các trang Public khác, cả guest/authenticated; chỉ rõ AJAX route pairs vs native route pairs. Không giảm CSP/auth.

## N6 — Tích hợp Addons tự động

**Issue:** [#46](https://github.com/isbase64/myapp/issues/46). **Phụ thuộc:** N2+N3+N5.

Chuẩn hóa route metadata của addon: path, shell/CSP, fragment support, quyền/owner, lifecycle mount/unmount. Addon mới tự được delegate `loadPage` trong phạm vi compatible; native cho standalone. Không sửa router lõi mỗi lần thêm addon. Không chạy arbitrary scripts không được bảo vệ, không tải domain ngoài, không gây memory leak khi addon disable/uninstall.

**Đầu ra/DoD:** addon mẫu qua install/enable/disable có browser/permission tests, schema/contract cho developer và fallback chính xác; không phá addons hiện hữu.

## N7 — Điều hướng giữa layout/CSP

**Issue:** [#47](https://github.com/isbase64/myapp/issues/47). **Phụ thuộc:** N4+N5+N6.

Đặt policy rõ ràng `protected ↔ profile ↔ appearance`: same-shell safe AJAX, cross-shell/CSP native transition, trải nghiệm loader mượt không nhấp nháy. Bảo toàn URL/Back/Forward/focus/scroll khi có thể; không làm mất auth, cookie, redirect, service worker. Nếu có nhu cầu **tuyệt đối không hard reload** giữa mọi shell, cần ADR/threat model/App Shell migration riêng được chủ repo phê duyệt, không lén thay trong PR này.

**Đầu ra/DoD:** ma trận route pairs có evidence AJAX/native, mobile PWA/TWA smoke, CSP/security tests, rollback documented; không tuyên bố 100% AJAX trái với thực tế.

## N8 — QA, rollout, rollback và nghiệm thu

**Issue:** [#48](https://github.com/isbase64/myapp/issues/48). **Phụ thuộc:** N1–N7 đã kiểm chứng.

Tạo test matrix unit/HTTP/Chromium cho path/query/hash, auth/logout/permissions/CSP/CSRF, external/download, deep links, errors, slow network, addon lifecycle và layouts. Mobile 320/390, desktop 1280, vi/en, light/dark, PWA/TWA; desktop/mobile Back/Forward, footer/sidebar, skeleton/Metronic loader. Kiểm staging (ưu tiên VPS2 khi có kết nối), sau đó release nhỏ có health/readiness, smoke đúng SHA, đảm bảo cache JS/service worker đúng version và có rollback.

**Đầu ra/DoD:** PR/test/log/screenshot từng N#, staging PASS, production smoke/healthy và rollback tested; bàn giao tài liệu và danh sách ngoại lệ còn lại. Nghiệm thu thiết bị Android thật do người dùng xác nhận nếu cần.

---

## Quy tắc chung dành cho Codex

1. **Một Issue N# mỗi phiên Codex.** Mở issue tương ứng, đọc mã ở `main` mới nhất và so với baseline; không giả sử N# đã xong chỉ vì có PR #35.
2. **Một PR riêng cho mỗi giai đoạn**, nhánh `codex/navigation-n1` … `codex/navigation-n8`. PR liên kết Issue và có changelog, docs, DoD, evidence test/CI, blockers và rollback.
3. **Metronic 8.2.1**, i18n vi/en; tận dụng components. JS đơn giản, dễ debug; gom register/require vào đầu mối như `routers/index.js`; không thêm framework/router mới nếu không cần.
4. Giữ API/backend compatibility, quyền/CSRF/CSP, cookies/session, SEO, privacy, financial transaction, addons isolation. Không commit secrets, không truy cập database production cho test.
5. Mỗi thay đổi chạy **targeted tests + Fast CI**. **Không chạy Full CI nếu không có yêu cầu trực tiếp của chủ repo**. Health/readiness cho mọi deploy.
6. Staging VPS2 ưu tiên khi có kết nối; merge/deploy cần kết quả CI và điều kiện nghiệm thu. Không tự đẩy lên production những thay đổi kiến trúc/security chưa duyệt.
7. Theo dõi trạng thái: `PLANNED → IN_PROGRESS → PR_REVIEW → VERIFIED → DEPLOYED`. Chỉ đánh dấu `[x]` trên Epic #40 và bảng roadmap khi có PR SHA, CI evidence và xác nhận runtime phù hợp.
8. Known baseline: PR #35 `App.navigate/loadPage`, docs `GLOBAL_AJAX_NAVIGATION.md`. Issue #36 credential browser Object Storage là blocker độc lập; không gán sai cho navigation.

## Mẫu yêu cầu Codex

> Trong repo `isbase64/myapp`, thực hiện Issue **[N#]** theo #40 và `docs/NAVIGATION_N1_N8.md`. Chỉ triển khai phạm vi N#, kiểm tra baseline main, tôn trọng mọi phụ thuộc/chính sách CSP/permission. Test liên quan và Fast CI; **không Full CI** nếu tôi chưa yêu cầu. Tạo PR liên kết Issue, đính kèm acceptance evidence, không tự merge/deploy khi chưa được chấp thuận.

## Liên kết

- [Epic #40](https://github.com/isbase64/myapp/issues/40)
- [Chính sách điều hướng hiện hữu](GLOBAL_AJAX_NAVIGATION.md)
- [Roadmap dự án](ROADMAP.md)

Không có lịch thời gian áp đặt cho từng phần; Codex chỉ bắt đầu khi chủ repo giao Issue tương ứng.

N2 backend contract v1: [NAVIGATION_N2_CONTRACT.md](NAVIGATION_N2_CONTRACT.md). Source/HTTP/installed-addon test trên database riêng; N1 PR #50 đã được chủ repo duyệt và merge tại 1aac501, N3–N8 chưa triển khai. Không Full CI hoặc deploy trong N2.

N1 source inventory và ma trận nghiệm thu đã lập trên baseline d2be114; xem [NAVIGATION_N1_INVENTORY.md](NAVIGATION_N1_INVENTORY.md) và [NAVIGATION_N1_TEST_MATRIX.md](NAVIGATION_N1_TEST_MATRIX.md). N1 đã duyệt/merge; chưa nghiệm thu installed-addon/staging/Android; N2 PR_REVIEW, N3–N8 PLANNED. Không đổi runtime.

N3 router/lifecycle: [NAVIGATION_N3_ROUTER.md](NAVIGATION_N3_ROUTER.md), Issue #43, PR_REVIEW. N2 PR #51 đã merge/deploy tại 728362d, Fast CI/main CI/deploy và health/readiness PASS. N3 không tự merge/deploy, không Full CI; N4–N8 chưa triển khai.

N5 Public/Profile: [NAVIGATION_N5_PUBLIC_PROFILE.md](NAVIGATION_N5_PUBLIC_PROFILE.md), Issue #45, PR_REVIEW trên N3 a53e14e (phụ thuộc PR #52 chưa merge). N4 PR #53 là nhánh sibling PR_REVIEW, không nằm trong N5. Ma trận AJAX/native, installed-addon evidence và rollback ghi ở PR riêng; không Full CI/deploy. N6 xem mục bên dưới; N7 xem mục bên dưới; N8 chưa triển khai.


N6 Addons: [NAVIGATION_N6_ADDONS.md](NAVIGATION_N6_ADDONS.md), Issue #46, PR_REVIEW trên N5 5bc457d (phụ thuộc PR #54 và PR #52 chưa merge). Metadata route từ catalog được phép, owned mount/unmount API, registry socket đồng bộ và addon mẫu mới không đăng ký router. Main/runtime vẫn N2 728362d; N4 PR #53 là sibling không nằm trong N6. Evidence kiểm thử/Fast CI cuối ở PR riêng; không Full CI/deploy. N7 xem mục bên dưới; N8 chưa triển khai.

N4 protected navigation: [NAVIGATION_N4_PROTECTED.md](NAVIGATION_N4_PROTECTED.md), Issue #44, PR_REVIEW trên N3 a53e14e (phụ thuộc PR #52 chưa merge). N4-only diff, browser/Fast CI evidence và rollback ghi trong PR riêng. N5–N8 chưa triển khai; không Full CI hoặc tự deploy.


N7: Issue #47, PR_REVIEW trên N6 fc9a08d + dependency N4 eefa784 (merge checkpoint 9373616); N3/N4/N5/N6 PR #52–#55 vẫn chưa merge. Same scope/shell + contract v1 dùng AJAX; khác dùng native với loader theo Website Cơ bản, draft guards và pageshow cleanup. Personal Profile mẫu 1.0.5, không tự cập nhật package đã cài. Ma trận/acceptance/rollback: [NAVIGATION_N7_TRANSITIONS.md](NAVIGATION_N7_TRANSITIONS.md), evidence cuối tại PR. Main/runtime vẫn N2 728362d. Không Full CI/deploy; N8 chưa triển khai.


N8 acceptance (2026-10-15): [NAVIGATION_N8_ACCEPTANCE.md](NAVIGATION_N8_ACCEPTANCE.md). N1–N7 verified/merged, main/runtime 700a635, N8 isolated regression, bounded resource soak, guest canary/asset hashes and rollback drill evidence in its PR. VPS2 offline; isolated VPS1 alternative, no production DB QA. Physical Android/PWA/TWA owner acceptance remains pending; do not close Issue #48/Epic #40 or claim device certification. No Full CI or automatic installed-package upgrade.
