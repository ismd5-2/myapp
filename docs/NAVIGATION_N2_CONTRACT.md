# N2 — Backend HTML navigation contract v1

Issue [#42](https://github.com/isbase64/myapp/issues/42), Epic #40. Baseline main: d2be114823c468304734066b1ac01ee66741e145.
Dùng kết quả kiểm kê [N1 / PR #50](https://github.com/isbase64/myapp/pull/50); N1 vẫn PR_REVIEW, không gộp lại thay đổi của N1 vào PR này.

## Phạm vi triển khai

`services/pageNavigation.js` tập trung phân loại request/response, title encoding, fragment compatibility và metadata. `view.page/content` và native addon `host.view.document/page` dùng cùng helper. `middleware/response.js` khởi tạo fallback metadata trước auth/setup/maintenance/errors. Không viết router frontend mới, không đổi permission/CSP/CSRF/session/SEO hoặc nghiệp vụ ví.

Metronic **8.2.1** giữ nguyên vendor/DOM/CSS/JS. Container chỉ thêm meta layout/target và đọc scope từ header do securityHeaders đã tạo. Full-page SSR, auth documents, published appearance và addon standalone tiếp tục dùng renderer hiện hữu. Không thêm text frontend hay locale keys; title và message vẫn dùng i18n vi/en hiện có.

## Request

Áp dụng cho GET/HEAD trang HTML (không API/resource/download/share-url transport):

```http
GET /wallet HTTP/1.1
X-Requested-Page: ajax
Accept: text/html
X-App-From-Layout: metronic
X-App-From-Scope: protected
Cookie: auth_token=<session-test>
```

- `X-Requested-Page: ajax` là opt-in hiện có. Không có header → full SSR.
- Hai `X-App-From-*` là tùy chọn để tương thích App.loadPage hiện tại. Nếu được gửi, phải bằng layout/scope của response; giá trị thiếu không đoán origin shell.
- Khác layout/scope hoặc scope response không thuộc protected/profile/appearance → full document, không fragment. Header client **không cấp quyền**; auth/owner/grants/entitlement guards vẫn chạy trước render.
- API/resources/non-GET không tham gia contract. Nếu addon đã dùng render helper cho API/action HTML, body/title behavior cũ được giữ, không tự gắn fragment metadata.

## Response headers

| Header | Ý nghĩa |
| --- | --- |
| X-App-Page-Version: 1 | Version của contract cho request navigation |
| X-App-Page-Mode: fragment / document / native | Chỉ fragment được phép mount; document/native tải document theo native policy |
| X-App-Layout: metronic / standalone / none | Renderer/shell thực; none là fallback chưa được page renderer xác nhận |
| X-App-CSP-Scope | Header hiện hữu do securityHeaders tạo: protected/profile/appearance; không sửa policy |
| X-App-Fragment-Target: #kt_app_content_container | Chỉ có trên success fragment; không bao gồm wrapper/head/sidebar/footer |
| X-App-Page-Title | URL-encoded UTF-8, tối đa 180 Unicode code points; chỉ success fragment của page contract |
| X-App-Page-URL | Encoded local request path + query; không phải SEO canonical hay redirect. URL quá dài >4096 encoded bytes bị bỏ header, **không cắt thành target sai** |
| Content-Type: text/html; charset=utf-8 | HTML page/fragment; API/attachments/streams dùng format hiện hữu |
| Cache-Control: private, no-store | Navigation responses không được shared-cache hoặc phục hồi fragment cũ từ HTTP cache |
| Vary | X-Requested-Page, X-App-From-Layout, X-App-From-Scope trên render helpers để tách document/fragment/compatibility variants |

Title thay CR/LF/NUL bằng khoảng trắng, thay lone UTF-16 surrogates, cắt theo code point rồi encodeURIComponent; emoji sát biên không gây URIError/HTTP500. Nội dung HTML vẫn được EJS escape hoặc published appearance/addon renderer xử lý theo policy hiện hữu; metadata không là sanitizer cho arbitrary plugin HTML.

Full document không opt-in không có navigation response metadata. Các meta trong container: `app-layout=metronic`, `app-fragment-target=#kt_app_content_container`, `app-csp-scope` bằng response scope thực. Vary là thay đổi header cần thiết cho negotiation; body/SEO/status/CSP/cookie/redirect của full SSR giữ nguyên.

## Success example

```http
HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
X-App-Page-Version: 1
X-App-Page-Mode: fragment
X-App-Layout: metronic
X-App-CSP-Scope: protected
X-App-Fragment-Target: #kt_app_content_container
X-App-Page-Title: V%C3%AD%20c%E1%BB%A7a%20t%C3%B4i
X-App-Page-URL: %2Fwallet
Cache-Control: private, no-store

<section data-wallet-page>...escaped/rendered content...</section>
<script src="/js/wallet.js"></script>
```

`view.page` render đúng content view, `view.content` render body; document wrapper chỉ xuất cho full request hoặc incompatibility. Helpers chỉ promote metadata sau renderer hoàn tất thành công. Script hydration/nonce rebinding/unmount là N3, không tự execute JS ở backend.

## Native, errors, redirects và canonical

| Trường hợp | HTTP/body giữ đúng | Metadata/fallback |
| --- | --- | --- |
| Guest protected / expired, revoked session | full request302 login; AJAX JSON401 + data.redirect; stale cookie cleared | native; không title/target |
| Admin/owner/entitlement denied | JSON403 hoặc error404 theo guard hiện có | native; không expose success HTML |
| Force password | full302 profile/security hoặc AJAX JSON403; security recovery page được phép | native cho blocked route; guards không bị hạ |
| 404/500 | localized HTML/text error với status404/500 | native; không success fragment marker |
| Maintenance | HTML503/JSON503 + Retry-After; admin bypass hiện hữu | native |
| Setup | redirect /setup hoặc API503; initial setup full HTML | native; không biến setup thành AJAX page |
| Auth pages | AUTH_MAP full document ngay cả AJAX, hoặc authenticated redirect | document/standalone, hoặc native redirect |
| Personal Profile public/home/share | host.view.document luôn full HTML200 | document/standalone; không nhét vào container |
| Optional source scope/layout không compatible | full SSR200, metadata document | native document fallback |
| Content renderer trả full document có prefix/comment hoặc declared non-HTML/attachment khi đang xin success fragment | 409 empty HTML, không success title/target | native; legacy client cũng fallback vì !response.ok |
| API, static, archive/stream, OAuth, /share/url, metadata files | existing JSON/HTML/file/status/cookies/Location/cache headers | không enroll page metadata/hydration |

Không rewrite hoặc trust redirect từ client. `Location`/HTTP3xx, `response.redirected/url` và `JSON.data.redirect` do guard hiện hữu trả là nguồn sự thật; source headers không thể chỉ định target. Header URL chỉ là local target đã kiểm tra, không nhận Host làm origin.

SEO `Link: <...>; rel="canonical"`, robots/sitemap/verification, head injection và managed redirects giữ nguyên. Fragment không tự tạo canonical cho private route và không chứa document head. N3 đọc Link khi có; không dùng X-App-Page-URL thay canonical. HTTP regression so Link full/partial của core root và status/Location của managed SEO redirect.

## Route matrix được kiểm chứng

| Routes | Scope/layout | Full / compatible AJAX |
| --- | --- | --- |
| /app, /wallet, /wallet/deposits, /shop, /affiliate, /admin?tab=users | protected / metronic | document / fragment |
| /profile?tab=security | protected / metronic | document / fragment; source protected → fragment |
| /addons/manage | protected / metronic | document / fragment, sau auth guard |
| installed /addons/personal-profile | appearance / metronic | document / fragment, sau allowed/commerce guard |
| / core fallback | appearance / metronic | document / fragment |
| /p/about, /p/private | appearance / metronic | published content; private visibility redirect guest |
| / Personal Profile selected, /share/personal-profile/:slug | appearance / standalone | document / document |
| /api/addons/personal-profile/preview | protected / standalone API document | unchanged document, no navigation marker |
| /auth/login | protected / standalone | document / document hoặc redirect |
| /setup | **appearance hiện tại** / metronic setup document | native/full; header và meta cùng scope |

**Đính chính N1:** securityHeaders có `protectedPage` bao gồm setup nhưng `isStrictScriptPath` hiện **không bao gồm /setup**. X-App-CSP-Scope phụ thuộc strictScript, vì vậy /setup thực tế là appearance; N1 inventory từng ghi mismatch protected/appearance là suy luận chưa chính xác. HTTP thật xác nhận header/meta appearance, N2 không đổi CSP để “sửa” một mismatch không có. Cột scope trong snapshot N1 được thu từ registration vẫn là appearance.

## Verification và giới hạn

- Targeted unit/HTTP + SEO regression: **49 PASS / 0 FAIL / 0 SKIP**.
- New service unit/HTTP: 3 tests, gồm UTF-8/header safety, real SSR/full/fragment, metadata mismatch, XSS escaping, error status, HEAD, legacy API/action compatibility, wrong type/full document rejection và oversized URL omission.
- `test/integration/page-navigation-mongo.test.js`: actual createApp, JWT/AuthSession/User và MongoDB riêng `app_ci_navigation_n2`; **77 HTTP probes** cùng API draft/publish/homepage; addon Personal Profile được cài/bật thật và native dispatcher thật. No fake req.user, no production DB/volumes.
- Verify normal user denial/admin grants reader, forced password, expired session/cookie clearing, CSRF rejection, public/private pages, full/partial vi/en, installed addon denied role, standalone/share/API preview, archive download, API fragments, OAuth failure, SEO redirect, robots/sitemap/static/PWA và maintenance/setup.
- Baseline Chromium navigation 390/1280 + Fast CI: evidence exact-head ghi tại PR.
- Test trên VPS1 trong worktree riêng; installed-addon test dùng Node22.23 image, CPU1/RAM640MiB + disposable Mongo512MiB. Host Node22.12 không hỗ trợ permission flag của addon worker, nên không dùng host đó để chứng nhận native runtime.
- VPS2 offline. Không deployment, không Android acceptance, không Full CI. N2 chỉ backend; App.loadPage hiện tại chưa gửi From headers/consume mode/layout/target mới (N3).

## Chạy lại và rollback

```bash
node --test test/unit/page-navigation.test.js test/unit/global-navigation.test.js
# Chỉ disposable CI Mongo (localhost27017 hoặc27018, database app_ci); test tự dùng database riêng.
MONGO_URI=mongodb://127.0.0.1:27017/app_ci NODE_ENV=test JWT_SECRET=<test-only-key> \
  node --test test/integration/page-navigation-mongo.test.js
npm run ci:fast
```

Không có migration/env dependency/vendor change. Rollback revert commit N2 và giữ các renderer/guard cũ; source headers chưa được frontend bắt buộc nên rollback không làm client mất contract đang được sử dụng. Rollout/nonce+lifecycle/browser matrix thiết bị thật vẫn thuộc N3–N8.
