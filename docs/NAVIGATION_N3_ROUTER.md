# N3 — Router và lifecycle frontend

Issue [#43](https://github.com/isbase64/myapp/issues/43), Epic #40. Baseline main **728362d7302048d7f5e8452dedb1ab3915d7d393** sau N1 PR #50 và N2 PR #51 đã merge. N2 runtime/main CI/deploy đã xác minh; N3 chỉ chuẩn bị PR, không tự merge/deploy.

## Phạm vi và phần đã có

Đã rà scripts.js, mobile-shell.js, notifications.js, core-platform.js, loader và các cleanup hiện hữu. PR #35 đã có router/delegated listener/AbortController, PR #37/#38 đã có content-only loader và lựa chọn Metronic/skeleton. Giữ các thành phần này; không thêm router/framework/vendor patch hoặc thay nghiệp vụ.

- Request gửi layout/scope đang hoạt động theo [contract N2](NAVIGATION_N2_CONTRACT.md).
- Chỉ mount response 200 HTML, version=1, mode=fragment, layout=metronic, target chính xác và scope protected/profile/appearance khớp document. Thiếu metadata, attachment, JSON, redirect, lỗi HTTP, full HTML dù có prefix/comment đều native.
- Không dùng X-App-Page-URL làm redirect. Location/redirect trình duyệt và URL người dùng chọn giữ authority; không chèn JSON error vào shell.
- Request đang chờ cùng URL/options dùng chung Promise; generation bỏ kết quả xác nhận cũ, AbortController và loader token bỏ response cũ, kể cả khi transport không tuân thủ abort.
- Script global của shell không replay, kể cả mobile-shell/dashboard, notifications, addon-menu và ui-feedback.
- Nonce được chụp lúc bootstrap từ document đang hoạt động; fragment script dùng nonce này. Không sửa CSP middleware hoặc bật unsafe-inline.
- External script đã chèn không thể hủy chắc chắn bằng remove(). Fetch trang mới có thể tiếp tục, nhưng commit DOM chờ hydration cũ load/error/timeout 12 giây; cleanup DOM cũ trước commit mới. Hydration lỗi/timeout chuyển native; completion cũ không phát app:page-loaded.
- History giữ query/hash và state của feature khi replaceState; scroll lưu theo entry, Back/Forward phục hồi vị trí. Hash-only không fetch lại nội dung đã render. Tiêu đề vi/en được cập nhật trước event, focus về heading/anchor, menu link được đồng bộ.
- Loader delay/content-only/Reload/Wait và hai mode Metronic/skeleton dùng code hiện hữu. Native fallback/failure và navigation mới dọn loader.

## Lifecycle dùng chung

Cleanup chỉ chạy khi một fragment hợp lệ sắp thay trang. Cancel form, lỗi fetch hoặc fallback trước mount không tự tháo trang đang dùng. app:page-unloading có url cũ, nextUrl và container; app:page-loaded sau hydrate có url/container như trước.

Ví dụ page code:

```javascript
const { signal, onCleanup } = App.pageLifecycle();
document.addEventListener("example:event", handleEvent, { signal });
const timer = setInterval(updateLocalClock, 1000);
App.socket.on("example:changed", refresh);
onCleanup(() => {
  clearInterval(timer);
  App.socket.off("example:changed", refresh);
});
```

App.onPageCleanup(fn) trả hàm unregister. Mỗi page lifecycle có AbortSignal riêng; abort trước khi mount mới, cleanup callback độc lập có try/catch. Không disconnect App.socket chung hoặc tháo inbox/mobile shell.

Admin, Wallet, Shop và Affiliate nối cleanup hiện hữu vào registry, chỉ bổ sung lifecycle glue; Wallet tháo init listener trước khi script replay để không tích lũy global handlers. Không đổi API, transaction, permission, recent-auth, CSRF hoặc form logic. Kiểm toàn bộ luồng nghiệp vụ Protected thuộc N4; Profile/Public/standalone và addon adoption thuộc N5/N6.

## Ngoại lệ native

| Nhóm                                                                                                                                             | Hành vi                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Auth/OAuth/logout/change-language, auth aliases, setup                                                                                           | Native; giữ cookie/session/identity guards                 |
| /r/:code                                                                                                                                         | Native ngay trước fetch; không gọi attribution GET hai lần |
| API kể cả root /api, static/custom/PWA, download/export, share/url, robots/sitemap/SW                                                            | Native/resource transport                                  |
| Modifier/middle click, target khác _self, download, data-native-navigation/data-no-ajax, disable-smooth, Bootstrap/Metronic toggles, raw #anchor | Listener chung không chiếm thao tác                        |
| External/non-HTTP, không có container, thiếu contract                                                                                            | Native                                                     |
| Khác scope/layout, Personal Profile standalone, full document, 401/403/404/500/503, redirect/attachment/JSON/network failure                     | Native sau validation; giữ SSR/guard hiện hữu              |

Không chứng nhận mọi route trong domain thành AJAX, không ép standalone vào Metronic.

## Kiểm thử và evidence

- test/unit/navigation-n3.test.js chạy shipping router bằng VM: contract rejection, dedupe/headers, aborted response, stale/cancelled confirmation, cleanup/unregister/signal, native policy và serialization hydration.
- Targeted unit/HTTP + legacy/i18n/mobile/core/financial regressions: **74 PASS, 0 FAIL/SKIP**.
- test/browser/navigation-n3.browser.test.js dùng Chromium, securityHeaders thật và helper N2; 12 tổ hợp **320/390/1280 × vi/en × light/dark**, CSS Metronic shipped, cả loader modes. Assert query/hash, Back/Forward/scroll, replace, delegated links, focus/menu/title/event, duplicate fetch, rapid fetch, slow external script, one live timer/socket/handler, inline nonce không CSP violation và giữ shell.
- Browser thêm 15 click exemptions, 19 native cases (metadata/layout/scope/type/document/status/redirect/network/script error/timeout), warning Reload/Wait vi/en và cleanup khi hủy request chậm.
- Real Mongo/JWT/AuthSession/User + installed Personal Profile trên database/container riêng: **77 HTTP probes PASS**, giữ auth/grants/CSRF/standalone/API/download guards của N2. Container test đã xóa; không database production.
- Giữ global-navigation.browser.test.js và page-loader-modes.browser.test.js; fixture cũ khai báo contract N2 mới. Các assertion source cũ được đổi sang Promise hydration và vẫn kiểm await/lifecycle, không bỏ bài test.
- Fast CI exact head và các kết quả Chromium cuối ghi tại PR; không chạy Full CI. Browser fixture không thay cho staging/Android thật hoặc financial acceptance N4. Không sử dụng database production.

## Rollback

Revert PR N3; N2 backend giữ legacy request compatibility nên frontend cũ vẫn dùng được. RELEASE_SHA trong URL scripts.js đã có để invalidation khi một release được duyệt. Không migration/dependency/env mới. N4–N8 chưa triển khai ở PR này.
