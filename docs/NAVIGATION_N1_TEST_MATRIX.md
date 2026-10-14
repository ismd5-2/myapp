# N1 — Ma trận kiểm thử và bàn giao N2–N8

Baseline d2be114823c468304734066b1ac01ee66741e145. Issue #41. Đọc cùng [inventory](NAVIGATION_N1_INVENTORY.md).
PASS chỉ áp dụng phạm vi được ghi; fixture không là staging/production acceptance.

## Exact route pairs và reproduction

Trên desktop 1280×800 hoặc mobile 390×800: mở source bằng URL trực tiếp; dùng anchor menu/shortcut tương ứng (hoặc App.navigate(target) ở Console khi link không tồn tại trên trang). Theo dõi Network với Preserve log, lọc Document/Fetch; dùng Back/Forward, sau đó deep link/refresh. Đừng tắt CSP, đổi cookie hoặc dùng fake production account. Trong fixture, document identity được đo, không suy native chỉ từ animation.

| Source → target | Cách gọi trên UI/source | Kết quả hiện tại / mong đợi an toàn | Phân loại và bằng chứng N1 |
| --- | --- | --- | --- |
| /app → /wallet | shortcut/lịch sử ví | một fragment fetch, document giữ nguyên | protected → protected; pair fixture PASS 390/1280 |
| /app → /profile | nút Account | AJAX probe rồi document GET | protected → profile; pair fixture PASS 390/1280 |
| /profile → /app | footer Home | AJAX probe rồi document GET | profile → protected; pair fixture PASS 390/1280 |
| /app → /addons/manage | mobile footer / Xem tất cả | AJAX probe rồi document GET | protected → appearance; pair fixture PASS 390/1280 |
| /addons/manage → /app | footer Home | AJAX probe rồi document GET | appearance → protected; pair fixture PASS 390/1280 |
| /addons/manage → / (Personal Profile selected) | logo/Home hoặc App.navigate('/') | full HTML rejected, document GET | cùng appearance nhưng SSR standalone; pair fixture PASS; actual addon EJS không container/navigator |
| / (Personal Profile selected) → /app | URL/link được cấu hình; hiện template không có /app shortcut mặc định | document GET trực tiếp, không có App navigator | pair fixture synthetic anchor PASS; actual EJS structure verified, production pair chưa nghiệm thu |
| /app → /wallet/deposits → /shop → /affiliate → /admin?tab=users | Home/menu, admin grant required | same protected fragment, title/history/footer đúng | actual SSR full/AJAX + guards PASS; full page business flow/browser vẫn N4 |
| /profile → /profile?tab=security → ?tab=activity | account tabs | App.loadHtml registry JSON HTML, history local | source verified; real tab browser acceptance N4/N5 |
| /addons/manage → /addons/personal-profile | Mở tiện ích | same appearance fragment; allowed/commerce checks | source verified; installed addon runtime not certified |
| /addons/personal-profile → /api/addons/personal-profile/preview | preview action | native standalone preview, no page injection | API-prefix exclusion + host.document verified; owner runtime N6 |
| /addons/manage → /p/about | published custom anchor nếu có page | same appearance fragment nếu valid renderer | conditional project page, not installed fixture; N5 |
| /app → /auth/login, /api/*, file download/external | native links/actions | native, không page fetch | baseline Chromium global-navigation PASS; unit exclusions PASS |
| /shop → /r/:code | referral anchor nếu có | hiện có thể AJAX fetch rồi redirect native, cookie side effect | source finding; real attribution/replay acceptance N2/N3/N4 |
| /app → /login-approvals/:id | notification action | native appearance boundary + owner check | source; owner/session runtime N4 |
| /app → /settings → /profile?tab=security | legacy settings URL | redirect/native, không fragment | HTTP guard/redirect fixture PASS |
| /setup → protected page | after successful setup | native document, correct meta/scope | source mismatch identified; first-install acceptance N7 |

Không nói các cặp native “chưa hoạt động” nếu bảo mật yêu cầu native. Các điểm chưa đạt trải nghiệm AJAX rộng hơn là standalone thiếu bootstrap, fragment/shell metadata chưa có, lifecycle chưa thống nhất; giải quyết theo N2–N7 và vẫn giữ ngoại lệ hợp lệ.

## Bộ kiểm tra chuẩn cho từng route mới

| ID | Input / trạng thái | Assertion | Gate |
| --- | --- | --- | --- |
| HTTP-01 | GET trực tiếp + GET X-Requested-Page: ajax; vi/en | status/type/title/scope; document vs fragment đúng; không trả whole document vào content | N2 |
| HTTP-02 | guest/user/admin/grant-reader; denied owner/paid/disabled addon | 302 hoặc JSON401/403/404 đúng; không lộ private HTML/data | N2/N4/N6 |
| HTTP-03 | expired session, forcePassword, maintenance, setup | native login/security/maintenance/setup; không giảm guard | N2/N7 |
| SEC-01 | same/different scope, request nonce, inline/external scripts | active document CSP giữ nguyên; inline blocked đúng; không unsafe-eval/bypass | N2/N3/N7 |
| ROUTE-01 | click, dynamic link, App.navigate; ctrl/meta/shift/alt/middle/target/download | đúng một navigation; native semantics giữ nguyên | N3 |
| ROUTE-02 | path/query/hash/same-page hash; Back/Forward; refresh/deep link | rendered route/URL/title/focus/scroll/tab đồng nhất | N3/N4 |
| RACE-01 | slow A → fast B; timeout/error/redirect/full HTML/non-HTML | A không hydrate sau B; native fallback đúng; Reload/Wait đúng mode | N3/N7 |
| LIFE-01 | lặp A↔B 20 lần, addon enable/disable/uninstall | không trùng sockets/listeners/timers/charts; cleanup/abort; không stale writes | N3/N4/N6 |
| UX-01 | 320/390/1280, vi/en, dark/light, Metronic/skeleton | chrome/footer/header còn hiện; no overflow; keyboard/accessibility; draft cancel | N4/N5/N7 |
| EXC-01 | OAuth/auth/language/logout/API/assets/attachments/share redirect/external | native/server redirect, cookies/owner/CSRF giữ đúng | N2/N7 |
| REL-01 | actual installed addons + PWA/TWA staging; runtime SHA/SW caches | đúng phiên bản, healthy/readiness; rollback tested; Android thật riêng | N8 |

## Acceptance cho các bước tiếp theo

| Phần | Đầu vào N1 / quyết định cần nghiệm thu |
| --- | --- |
| N2 | Metadata shell/fragment/scope/title/redirect/status; exceptions auth/API/standalone; grant/owner HTTP regressions. Không coi API JSON {html} như HTML page fragment. |
| N3 | Mở rộng router hiện có, stale request và nonce-safe hydration/lifecycle/focus/history; không viết router trùng. Native referral GET và dedicated page callbacks phải phân loại. |
| N4 | Protected Admin/Mobile/Wallet/Shop/Cart/Affiliate; repeated lifecycle/draft/session/grants. /cart không là route mới; giữ nghiệp vụ tiền. |
| N5 | Core-home versus selected standalone addon; profile/public custom pages, vi/en addon literals; same scope nhưng khác document renderer vẫn native. |
| N6 | Installed addon export/prefix/public policy + assets + owner/entitlement/trust; automatic mount/unmount contract. Snapshot example manifests không đủ. |
| N7 | Cross-scope/layout policy, /setup header/meta parity, full/native UX/PWA; không hạ CSP để đạt “100% AJAX”. |
| N8 | Staging thật đúng SHA, installed addons, browser matrix đầy đủ + Android thật; production smoke/rollback chỉ khi được giao. |

## Evidence đã chạy

Môi trường: VPS1 isolated worktree /tmp/quangit-navigation-n1; Node22 image quangitpro-app:latest, network none, một CPU, RAM512–640MiB. Dùng dependency của image (host node_modules thiếu AWS SDK); không mount env/DB/socket/writable production volume. Browser HTTP chỉ loopback trong container.

- Targeted: 8 unit files + test/integration/http.test.js, **47 PASS / 0 FAIL / 0 SKIP**.
- Baseline Chromium test/browser/global-navigation.browser.test.js: **1 PASS / 0 FAIL / 0 SKIP**, hai viewport390/1280; anchor/policy/history/title/hash/races/native exclusions và chrome-preserving loader.
- Actual router/view/securityHeaders/pageAuth/admin HTTP diagnostic: **132 requests hoàn tất**, vi/en × guest/user/admin × full/AJAX ×11 paths; assertions cho protected SSR/status/scope/title + actual standalone addon EJS PASS. req.user là fixture, siteLayout.published={} để không đọc DB.
- Route-pair Chromium diagnostic: **14 PASS**, 7 pairs ×2 viewport; raw requests in pairs-evidence.jsonl. Shell là fixture tối thiểu; không chạy installed addon/business flows.
- Static registrations: **414 core rows / 33 source files / 46 native manifests**, HEAD/static wildcard riêng; registration process không thực thi handler.
- Fast CI: ghi kết quả exact-head tại PR; local command bên dưới. **Không Full CI.**
- Không có authenticated staging session hoặc installed snapshot trên VPS2 (offline); không production deployment/Android certificate trong N1.

## Tái hiện

Chạy từ repository root có dependencies đầy đủ, trong môi trường test không nối database production:

```bash
N1_BASELINE=d2be114823c468304734066b1ac01ee66741e145 node docs/navigation-n1/collect.cjs
NODE_ENV=test APP_URL=http://localhost:3000 node docs/navigation-n1/http.cjs
CHROME_PATH=/usr/bin/chromium node docs/navigation-n1/pairs.cjs
node --test --test-concurrency=1 test/unit/global-navigation.test.js test/unit/legacy-frontend.test.js test/unit/page-loader.test.js test/unit/page-loader-modes.test.js test/unit/csp-hardening.test.js test/unit/personal-profile.test.js test/unit/addon-native.test.js test/unit/auth-redirect.test.js test/integration/http.test.js
CHROME_PATH=/usr/bin/chromium node --test test/browser/global-navigation.browser.test.js
CI_BASE_SHA=d2be114823c468304734066b1ac01ee66741e145 npm run ci:fast
```

collect.cjs ghi routes.json và chỉ chẩn đoán registration; http.cjs/pairs.cjs dùng loopback và fixture trong process riêng. Không gắn chúng vào app/router production. Fast CI phải đối chiếu HEAD đã commit; no-changed-files không được tính PASS thay cho checks.
