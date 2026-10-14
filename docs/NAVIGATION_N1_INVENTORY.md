# N1 — Kiểm kê điều hướng QuangIT

Issue [#41](https://github.com/isbase64/myapp/issues/41), Epic #40. Ngày 2026-10-14.
Baseline **d2be114823c468304734066b1ac01ee66741e145** (main); PR #35 đã merge tại **bccd6c3f3c13b7d661507e9ca472b281e2b3b550**. N1 chỉ thêm tài liệu và công cụ chẩn đoán trong docs; không thay runtime, vendor Metronic 8.2.1, locale, quyền, CSP, CSRF, dữ liệu hay deployment.

## Nguồn và cách đọc inventory

- [routes.json](navigation-n1/routes.json): **414 khai báo method/path lõi**, đăng ký thật qua Express từ **33 source files**, kể cả routes sinh bởi vòng lặp; mỗi dòng có source/mount, guard, permission, CSP, layout/output/caller/hydration/exception.
- Các field contract là **phân loại từ code**, không phải certification HTTP cho mọi endpoint. Permission ghi từ middleware và Permission Engine; kiểm tra owner/receipt/recent-auth trong handler/service vẫn áp dụng. Các closure guard được giữ dưới dạng excerpt để không đánh đồng route không có middleware auth với route công khai.
- Cùng tệp chứa **46 manifest native addon mẫu**, prefix/public/homepage và các khai báo method/path literal kèm số dòng. Đây là khả năng của source mẫu, **không phải danh sách đã cài**. Declaration relative path phải ghép với native export/prefix; computed paths/nested mounts không được coi là đã xác minh chỉ từ regex.
- [collect.cjs](navigation-n1/collect.cjs) tái tạo snapshot ở root repository. Chỉ đăng ký routers, không listen, không connect Mongo/Redis, không thực thi handler. HEAD implicit của GET và static wildcard không nhân thành vô hạn rows.
- [http-evidence.jsonl](navigation-n1/http-evidence.jsonl): HTTP renderer/guards thật với req.user fixture, vi/en, guest/user/admin, full/AJAX; không là bằng chứng login/session production.
- [pairs-evidence.jsonl](navigation-n1/pairs-evidence.jsonl): Chromium 390/1280, navigator đang phát hành và securityHeaders thật trong shell tối thiểu; không thay cho acceptance thiết bị Android hoặc nghiệp vụ addon thật.
- Đã đọc ROADMAP, NAVIGATION_N1_N8, GLOBAL_AJAX_NAVIGATION, PROJECT_STATUS, AGENTS và CI_POLICY. Worktree riêng trên VPS1; VPS2 offline. Không dùng database/writable volume production.

## Thứ tự dispatch và quyền

`app.js`: requestContext → securityHeaders (nonce/scope) → cookie/i18n/response → sensitivePaths/body parsers → routers.public → custom/static/uploads → SLO/security-defense/write gate → csrf/optionalAuth/maintenance/analytics → rate limit → setupGuard/setup → routers → 404/errorHandler.

`routers/index.js`: public addon assets **trước native dispatcher**, native homepage/share/private prefix **trước** core addon/API/page routers. Do đó `GET /` có thể bị addon homepage chặn trước `pages.js`; không thể suy output chỉ từ PAGE_MAP.home.

`pageAuth`: guest full GET → 302 login; AJAX → JSON401. Force-password → profile/security (AJAX JSON403). `admin` kiểm Permission Engine, **không chỉ role==admin**; /admin chấp nhận any effective admin grant, từng API áp dụng grant read/write. Bảo trì trả full maintenance HTML503 hoặc JSON503; setup redirect /setup hoặc API503. Frontend fallback native giữ các guard này.

## Bảng trang, shell, scope và caller

Tất cả trang dưới đây là GET (HEAD implicit); full/AJAX là output sau khi qua guard. “Hydrate” chỉ có nghĩa có đường nạp script trong code, chưa chứng nhận toàn bộ lifecycle.

| Route chính xác | Auth/quyền | Layout + scope | Full / AJAX | Caller và hydration hiện tại | Exception |
| --- | --- | --- | --- | --- | --- |
| /app | pageAuth | container Metronic; protected | document / mobile/home fragment + encoded title | mobile footer Home, header/shortcut; mobile-dashboard.js global lắng nghe page-loaded | khác scope/native; dashboard không có script riêng trong fragment |
| /wallet | pageAuth; API owner | container; protected | document / wallet/content fragment | mobile/home, menu Người dùng; wallet.js + cleanup/disposed | auth, CSP, lỗi; không thay ledger |
| /wallet/deposits | pageAuth; API owner | container; protected | document / wallet/deposits fragment | nút nạp tiền; wallet-deposits.js | recent-auth/CSRF ở thao tác API |
| /shop | pageAuth; API owner | container; protected | document / shop/content fragment | Home/menu; shop.js, cleanup, cart identity reload | **không có SSR /cart**; giỏ trong /shop + /api/shop/cart |
| /affiliate | pageAuth; API owner | container; protected | document / affiliate/content fragment | menu Người dùng/Home; affiliate.js cleanup | /r/:code là redirect riêng |
| /admin?tab=… | pageAuth + any admin grant | container; protected | document / users/content fragment | menu/footer/Admin tab; admin.js + activeInstance.cleanup | từng tab/API có grant riêng; tab không tạo SSR route mới |
| /profile?tab=profile,security,notifications,activity | pageAuth | container + published appearance; **profile** | document / account/content fragment | mobile Account, /app account link; profile-content.js, App.loadHtml registry khi đổi tab | profile ↔ protected native; password/2FA/avatar identity refresh native |
| /login-approvals/:id | pageAuth + approvalDetails(user,id) | container; **appearance** | document / account/login-approval fragment | notification approval link | đã auth vẫn appearance; không suy scope từ auth |
| /addons, /addons/manage | pageAuth | container + published appearance; appearance | document / catalog/manage fragment | menu, mobile footer Addons; addon-catalog.js / addon-manage.js | protected ↔ addons native |
| /addons/examples | pageAuth + admin grant | container; appearance | document / examples fragment | addon quản trị/examples links | API ZIP native |
| /addons/:id | pageAuth + manager.allowed + commerceAccess | container + published appearance; appearance | document / addons/page fragment | addon-menu, catalog/manage links; /api/addons/:id/ui.js, addon i18n JSON | enable/lastOpenedAt được ghi khi mở GET; chưa chứng nhận mọi addon lifecycle |
| / (core fallback) | public, optionalAuth | container + published appearance; appearance | document / home/content fragment | menu logo/Home, template anchors; home/content scripts | chỉ chạy nếu native homepage không nhận request |
| / (Personal Profile homepage) | addon enabled/homepage/not quarantined; public paid policy | **standalone** public.ejs; appearance | **document cả khi X-Requested-Page: ajax** | home.js; không scripts.js, không content container; links quản lý/profile/social native | HTML document guard fallback; không inject vào shell |
| /share/personal-profile/, /share/personal-profile/:slug | public published profile; native policy | standalone public.ejs; appearance | document / document | share/native anchors + home.js | status/not published; giữ YouTube frame policy |
| /api/addons/personal-profile/preview | native auth + manager.allowed/commerce + preview(owner) | standalone public.ejs; **protected** | document / document | preview action native/API prefix exclusion | không chuyển thành fragment |
| /p/:slug | enabled public project page; authenticated visibility redirect | view.content + published appearance container; appearance | document / appearance HTML fragment + title | published header/footer/page links | /app ↔ custom page native; custom scripts/lifecycle cần N5/N6 |
| /auth/login, /auth/register, /auth/forgot-password, /auth/reset-password, /auth/verify-email | guest/optionalAuth, token/redirect rules | AUTH_MAP standalone; protected | full auth document kể cả AJAX (hoặc authenticated redirect) | auth form/native links; identity scripts | không page hydration; OAuth/token/cookie native |
| /login, /register, /forgot-password, /reset-password, /verify-email | legacy aliases | redirect; scope theo pathname | 308 giữ query → /auth/* | legacy anchors có thể bị delegate thử rồi fallback redirect | /forgot-password và /reset-password protected; các alias còn lại appearance |
| /settings | pageAuth | appearance redirect | 302 → /profile?tab=security (guest AJAX401) | legacy security links | không fragment |
| /change-language | validated vi/en; safe local return | appearance redirect | cookie + 302 | header/footer language link và App.changeLanguage | native để thay cookie/bundle |
| /r/:code | public rate limit + affiliate service validation | appearance redirect | attribution cookie + redirect | link giới thiệu bên ngoài | chưa nằm native-prefix list; navigator có thể fetch trước khi fallback redirect; N2/N3 cần kiểm cookie/attribution, không sửa N1 |
| /setup, POST /api/setup | setup guard/service + rate limit | setup container / API | full setup / JSON | native initial install/form | container meta mặc định appearance nhưng securityHeaders của /setup là protected; cần N2/N7 xác minh, không ép AJAX |

Nguồn chi tiết: routers/pages.js, routers/addons.js, routers/setup.js, routers/affiliate.js, services/view.js, services/addons/native.js, examples/addons/personal-profile/{addon.json,host.js,views/public.ejs}, public/js/{scripts,mobile-shell,profile-content,admin,wallet,shop,affiliate,mobile-dashboard,addon-menu}.js và views/themes/default/**.

## API/static/download/redirect: tuyệt đối không page hydration

Mọi method/path cụ thể trong routes.json; các nhóm sau là mount thực, không phải đoán endpoint. API mặc định JSON chuẩn, có owner/service checks; HTML trong API không làm route trở thành page.

| Mount / endpoint nhóm | Guard/permission / output | Caller và fallback |
| --- | --- | --- |
| /api/auth | auth từng route; login/register/token/passkey/social callback/Telegram; JSON hoặc OAuth redirect | auth JS/API client; native cookie/session/social transitions |
| /api/admin; /api/admin/analytics; /api/admin/configs | auth + admin Permission Engine; resources read/write; diagnostics/backup có file | admin.js/modules App.fetch; backup download native |
| /api/admin/{languages,layout,seo,site-assets} | auth/admin + languages/layout/seo grants; code/receipt/recent-auth theo handler | Admin Website; preview JSON/HTML/file native, không loadPage |
| /api/admin/core; /api/admin/core/webhooks; /api/admin/security-defense | auth/admin; Permission Engine module grants + recentAuth theo route | Core Platform JS/App.fetch; event page links dùng App.navigate |
| /api/admin/{wallets,deposits,commerce,affiliate} | auth/admin; wallets/deposits/commerce/affiliate read/write; recentAuth/CSRF writes | Admin tài chính; giữ ledger/transaction/receipt |
| /api/{wallet,wallet/deposits,shop,affiliate} | auth, owner-scoped service; recentAuth ở checkout/transfer/writes | wallet/deposit/shop/affiliate/mobile-dashboard; App.fetch |
| /api/admin/addons | auth/admin addons.manage + rate limit; inspect/install/enable/trust/ZIP | addon admin form, native archive download |
| /api/addons (API) | auth + allowed/commerce/budget theo handler; JSON hoặc UI script | addon manager/runtime; fetch/script src, không page navigator |
| /api/addons/:id/assets/*asset | enabled + assets whitelist; private assets allowed/commerce, publicAssets policy | script/style resource; trước native dispatcher |
| /api/core; /api/system; /api/notifications; /api/integrations; /api/search | endpoint-specific auth/keys/public health/webhook/rate limits; guards và source trong JSON | App.fetch/API callers; không suy cả mount public |
| /api/fragments/section/:type/:action, /modal/:type/:action (GET); /section, /modal (POST) | fixed services/fragments registry, definition.auth/force-password; JSON {id,html}, POST qua CSRF | App.loadHtml/App.loadModal; khác page fragment contract |
| /api/system/ci-progress; /api/security/csp-report | đăng ký public trước session/setup; verifier OIDC/rate limit hoặc sanitized CSP collector | GitHub callback/browser reporter, không page |
| /api/mobile/version, /.well-known/assetlinks.json, /manifest.webmanifest, /sw.js, /pwa/*.png | metadata/static public trước setup/maintenance | browser/SW/TWA; native/resource |
| /robots.txt, /sitemap.xml, /google<hex>.html | SEO public validated verification; sitemap whitelist | crawler native; regex verification trong JSON |
| /js/vendor/simplewebauthn.js; /custom/custom.css, /custom/custom.js | app.js direct routes; whitelisted bundle/published custom asset | resource only, không fragment |
| /uploads/*; public static /css,/js,/media,/plugins,…; /socket.io/* | storageMedia ACL/service or Express static; Socket.IO server transport ngoài SSR route stack | resource/socket only; HEAD/file semantics giữ nguyên |
| /api/admin/backups/:id/download; /api/admin/system/diagnostics; /api/admin/{seo,layout}/export; addon example/backups ZIP | auth/admin + resource grant; Content-Disposition attachment | native tải file dù một số payload JSON |

Native addons: dispatcher chỉ nhận homepage GET/HEAD, /api/addons/*, /share/*, /addons/:id/** alias child paths. **/addons/:id root vẫn là authenticated core page.** Public/private flags, allowed roles/permissions/commerce, quarantine/trust/digest/locks/runtime budget và service owner checks giữ nguyên. API-key gateway là auth/API riêng. Các share notes/files/url/QR và native HTML/file responses được xác định từ manifest/host source; không ép chúng vào page contract. /share/url/* đã bị navigator loại trực tiếp.

## Đã hoàn thành ở baseline — không làm lại

PR #35: một delegated anchor listener, App.navigate/loadPage, query/hash/history/renderedUrl, AbortController + hydration generation guard, encoded title, HTML/status/redirect/CSP fallback, giữ modifier/download/target, notifications/Core Platform actions và version RELEASE_SHA. Metronic reinit có sẵn; không viết router mới.

PR #37/#38: loading content-only và tuỳ chọn Metronic/skeleton + timeout Reload/Wait; mobile shell cập nhật sau history commit. N1 chạy regression cho các phần này, không sửa lại loader.

## Blocker và ranh giới được chứng minh

1. **JS/shell:** Personal Profile public.ejs không scripts.js/container/meta scope. Actual EJS render xác nhận; từ homepage không có App.navigate. Tải document native là fallback đúng.
2. **CSP:** securityHeaders cấp protected/profile/appearance theo pathname, trước addon. Cùng Metronic container vẫn không đồng nghĩa cùng CSP; /app ↔ /profile và /app ↔ /addons/manage fetch fragment rồi tải document native. Pair fixture đo đúng hai request, không phải “loadPage không chạy”.
3. **SSR:** host.view.document luôn render full HTML, không đọc X-Requested-Page. /addons/manage → standalone / phải native ngay cả cùng appearance scope. view.page/content mới có fragment/title.
4. **Metadata chưa có contract:** chưa có header shell/layout hay fragment marker chuẩn; canLoadPage chỉ kiểm source container và exclusions trước fetch. N2 phải thiết kế từ baseline này.
5. **Lifecycle cần mở rộng:** hydratePage replays scripts/Metronic nhưng không có generic unmount contract. Admin/wallet/shop/affiliate có cleanup riêng; wallet.js vẫn đăng ký init trên page-loaded mỗi lần script replay, khác shop/affiliate có remove previous init. Đây là **source risk**, chưa đo memory leak runtime; N3/N4 cần repeat transitions.
6. **Nonce cần test riêng:** executePageScripts sao chép attributes/nonce từ response mới, không rebind active-document nonce như App.loadHtml làm. Same-scope fragments có inline executable script sẽ cần test dưới CSP thực. Không kết luận các trang protected hiện tại đều hỏng: scripts trang chính được rà là external self.
7. **Phân loại không thể suy từ URL/auth:** /login-approvals/:id authenticated nhưng appearance; /api/.../preview là standalone protected; /setup scope header/meta lệch; không có /cart SSR. /r/:code là GET thay attribution cookie chưa bị loại trực tiếp.
8. **i18n baseline addon:** public.ejs/host preview còn literal Việt/“Preview”; ghi nhận để N5, không đổi vi/en/vendor ngoài N1.
9. **Giới hạn runtime:** chưa có authenticated staging session/installed-addon snapshot trên VPS2; không đọc production DB. Browser fixture không chứng nhận owner gates/financial actions/YouTube embed/SEO/Android thực. Không gán Issue #36 Object Storage credential cho navigation.

## Checklist route mới (đầu vào N2/N6)

- [ ] Ghi method, literal/param/regex path, mount order và producer; installed addon vs example source phải phân biệt.
- [ ] Ghi pageAuth/auth/admin grant, owner, entitlement, recentAuth/CSRF, setup/maintenance/force-password và side effects của GET.
- [ ] Ghi full renderer, DOM container, global CSS/JS, CSP header **và meta**, nonce/policy extras; đừng suy shell từ path.
- [ ] GET full và AJAX: status/type/title/redirect/fragment contract; standalone/API/download/auth luôn phân loại riêng.
- [ ] Anchor/JS/button/history callers: App.navigate hoặc native reason; modifiers/hash/query/target/download.
- [ ] Hydration mount/unmount, sockets/timers/listeners/abort/generation; cùng scope không chứng nhận script compatibility.
- [ ] Test bằng matrix bên dưới, vi/en và Metronic 8.2.1; không chỉnh vendor, tắt CSP/auth hay giả credential.
- [ ] Evidence đúng SHA + môi trường; Fast CI; Full CI chỉ khi chủ repo yêu cầu.

## N1 acceptance

- [x] Kiểm kê từng core registration + native example prefixes, nhóm trang/home standalone, shell/scope/guard/contract/caller/hydration/exception.
- [x] Đối chiếu / và Personal Profile với protected/profile/appearance bằng source, actual SSR và Chromium policy diagnostics.
- [x] Ghi exact pairs, reproduction, expected native/AJAX và loại evidence trong [test matrix](NAVIGATION_N1_TEST_MATRIX.md).
- [x] Ghi baseline đã hoàn thành, blocker có bằng chứng và classification checklist cho N2–N8.
- [x] Không thay behavior production; targeted/Fast CI riêng, không Full CI.
- [ ] Authenticated staging/installed-addon/Android acceptance: deferred N4–N8; optional staging headers chưa có vì VPS2 offline.

N1 cung cấp đủ đầu vào **thiết kế N2**; không chứng nhận N2–N8 hoàn thành hoặc mọi trang cùng domain AJAX. Trạng thái giao việc: **PR_REVIEW**; chỉ chuyển VERIFIED khi PR/evidence được nghiệm thu. Rollback chỉ revert tài liệu, không migration/release/deploy.
