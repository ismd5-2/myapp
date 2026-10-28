# QuangIT — Điều hướng loadPage dùng chung toàn domain (2026-10-14)

## Tổng quan

- Trung tâm: `public/js/scripts.js` → `App.navigate(url, options)` và
  `App.loadPage(url)`. Chỉ **một** delegated click listener trên document,
  tự bắt cả anchor tạo động từ Metronic, addons, menu, dashboard, profile,
  wallet, shop và affiliate. Không cần gọi `loadPage` tại mỗi component.
- Cùng origin/HTTP(S), trang GET trả **fragment HTML** qua header
  `X-Requested-Page: ajax` thì chèn vào
  `#kt_app_content_container`, nạp script riêng của trang,
  khởi tạo lại Metronic components, phát `app:page-loaded`.
- `App.navigate('/admin?tab=users')` dùng cho nút do JS tạo ra, đặc biệt
  notification links và Core Platform event actions. `App.loadPage` vẫn
  tồn tại để tương thích, `App.loadHtml` giữ API cũ.
- URL có query/hash, nút back/forward, scroll tới anchor và
  `document.title` phản ánh trang mới. Server trả header
  `X-App-Page-Title` trên fragment (URL-encoded để tiêu đề tiếng Việt an toàn qua HTTP headers).
- AbortController hủy request cũ khi chuyển liên tiếp; guard không
  tiếp tục execute/hydrate script cũ khi điều hướng mới đến.
  Loader có delay và token để tránh nhấp nháy/race.
- Khi backend trả 401/403, redirect, JSON/full document hoặc CSP scope
  không khớp: **fallback sang điều hướng native**. Không gắn HTML lỗi vào
  vùng nội dung, không bỏ qua phân quyền/cookie/csrf.

## Ngoại lệ cần tải trang theo cách truyền thống

Không dùng SPA cho các URL:

- Khác origin; non-HTTP(S); `/api/*` và tài nguyên tĩnh
  (`/js/*`, `/css/*`, `/media/*`, `/plugins/*`, `/assets/*`,
  `/uploads/*`, `/storage/*`, font/hình/zip/pdf/csv/APK...);
- `/auth/*`, `/logout`, `/change-language`, `/share/url/*`,
  `/.well-known/*`, sitemap/robots/service worker;
- Link có `download`, `target=_blank`, `disable-smooth`,
  `data-native-navigation` hoặc `data-no-ajax`, ctrl/shift/cmd/alt click,
  link `#anchor` dùng native scroll;
- OAuth/Telegram redirect, login/logout, chuyển/đổi phiên, mật khẩu/2FA,
  avatar/hồ sơ yêu cầu làm mới metadata/layout sau thay đổi, refresh do
  định danh giỏ hàng thay đổi.

Các lựa chọn này **không** được tự ý xóa bởi addon hoặc tính năng mới.

## Chuẩn frontend cho tính năng mới

Nếu cần link tới trang nội bộ, luôn dùng:

```html
<a href="/addons/manage">Quản lý tiện ích</a>
```

Tất cả menu Metronic và link tạo sau AJAX tự được bắt bởi listener chung.
Nếu action là button JS (không phải `<a>`), dùng:

```javascript
await App.navigate("/profile?tab=security");
```

Nếu cần tải file/đăng nhập/chuyển OAuth hoặc tác vụ đổi cookie, dùng link
thường hoặc `App.navigate(url,{native:true})`. Tuyệt đối không dùng
`history.pushState` thay cho loadPage để render **một trang khác**.

## Kiểm thử

- `node --test test/unit/global-navigation.test.js test/unit/legacy-frontend.test.js test/unit/page-loader.test.js`
- Chromium: `node --test test/browser/global-navigation.browser.test.js`, yêu cầu
  `CHROME_PATH` khi Chromium không ở đường dẫn chuẩn.
- Fixture đo các luồng: anchor động, GET nội bộ, title, hash, Back/Forward,
  request chậm bị hủy, không chuyển API/auth/tệp tải thành AJAX.
- Fast CI tự động khi thay đổi code. **Full CI chỉ chạy nếu chủ dự án yêu cầu.**

### Lưu ý phạm vi

Đã rà soát `public/js` first-party và template links chính. Không sửa
JS đã minify của Metronic/vendor hay bản sao third-party; đổi routing tại
điểm đăng ký chung tránh phải can thiệp từng addon. Một số trang đơn lẻ
không hỗ trợ SSR fragment sẽ fallback sang native document theo
Content-Type/CSP nhằm tránh giao diện bị lỗi.

Bản TWA/PWA hiện có sử dụng cùng router và tiếp tục áp dụng website updates khi
mở lại, không đòi build APK Android.

## Giới hạn thực tế & trải nghiệm loading (2026-10-14)

- `quangit.pro/` đang được addon Personal Profile xuất thành **trang HTML độc lập**; trang này không có Metronic shell hoặc `App.loadPage`. Vì vậy điều hướng qua nó vẫn native.
- Frontend phân nhóm CSP `protected` (/app, /admin, /wallet, /shop, /affiliate, /profile và /addons/manage), `profile` (các route con profile khác) và `appearance` (các addon và trang công khai khác). Đổi nhóm CSP yêu cầu tải document mới; **không được tắt guard để ép AJAX** vì sẽ phá bảo vệ và thực thi JS của addons.
- Với các route có fragment HTML và CSP phù hợp, `loadPage` giữ nguyên document/toolbar/footer. Khi AJAX chậm >120ms, skeleton **chỉ phủ content**, tránh hiệu ứng toàn trang trắng; skeleton khi khởi động/refresh đầu tiên vẫn toàn màn hình.
- Muốn loại bỏ _mọi_ native reload, phải thiết kế lại nhóm CSP/layout addon + public-home và kiểm thử bảo mật trước. Đây là phần kiến trúc riêng, không phải chỉ đổi event click.
- Test Chromium 390px/1280px xác nhận spinner scoped không che header/footer, loader tắt khi hydrate; các route protected/appearance khác scope vẫn fallback native theo thiết kế.

## N3 — Contract và lifecycle (2026-10-14)

Router gửi X-App-From-Layout/Scope và chỉ mount contract N2 version 1, fragment, Metronic, target cố định, scope matching và HTML 200 không attachment/document. Nonce được chụp từ document lúc bootstrap; script mới không dùng nonce response. Request trùng dùng chung Promise; stale confirmations/responses/hydration không commit trang mới. Cleanup page-scoped qua App.onPageCleanup/App.pageLifecycle trước DOM replacement; shared shell/socket/inbox vẫn tồn tại. History scroll/focus/menu/title vi/en được đồng bộ, kể cả replace và native fallback. /r/:code, setup/auth aliases, API roots/custom/PWA native trước fetch. Chi tiết/evidence/ngoại lệ/rollback: [NAVIGATION_N3_ROUTER.md](NAVIGATION_N3_ROUTER.md). Không Full CI hoặc deploy trong PR N3.

## N5 — Public/Profile và standalone

Profile tabs dùng các URL SSR thường với router N3; các trang Public Metronic cùng appearance dùng AJAX khi contract v1 phù hợp. Personal Profile 1.0.4 khai báo standalone/native và có bootstrap nhẹ App.navigate/loadPage chỉ điều hướng native, theme/vi/en/page-loader; không fetch/mount Protected HTML. Site / do addon chọn vẫn native, cùng CSS/SEO/preview guards. Xem [NAVIGATION_N5_PUBLIC_PROFILE.md](NAVIGATION_N5_PUBLIC_PROFILE.md) cho ma trận, test và rollout/rollback. Không Full CI/deploy trong N5.

## Nghiệm thu web và Android — 16/10/2026

[Báo cáo nghiệm thu 16/10/2026](NAVIGATION_FINAL_ACCEPTANCE_20261016.md). N1–N8 chuẩn hóa điều hướng web; từ native trong các bảng route là tải document của browser. Ứng dụng Android native cần UI và lifecycle Android cùng API tương thích; không biến thành app native chỉ bằng router web hoặc Bubblewrap. Gate thiết bị thật còn chưa thực hiện và được theo dõi riêng.

Android native và gate thiết bị thật được theo dõi riêng tại [#81](https://github.com/isbase64/myapp/issues/81); chưa có chứng nhận Android/PWA/TWA thật.
