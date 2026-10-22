# UI1 — Metronic component lifecycle và lazy assets

**Scope:** frontend Metronic 8.2.1, các trang dùng `App.navigate/loadPage` và fragment/modal. UI1 dựa trên findings của UI0 [PR #157](https://github.com/isbase64/myapp/pull/157), tài liệu `UI0_CLOSEOUT.md` tại branch UI0. UI0 audit complete, UI0 branch vẫn Draft/unmerged ở thời điểm bắt đầu UI1.

## Thay đổi

- `public/js/ui-components.js`: một registry `App.ui`, dùng namespace hiện có `App`; không dựng router mới, không thêm package NPM và không can thiệp backend.
- `App.ui.register(name, { selector, assets?, mount })`: đăng ký component first-party một lần từ script dùng chung, cho phép khai báo `mount(element, ctx)`; `mount` trả cleanup function hoặc Promise cleanup function.
- `App.ui.mount(container?)` idempotent, tự nhận DOM mới sau `app:page-loaded`. `App.ui.unmount(container?)` dọn listener/socket/AbortController theo `app:page-unloading`, trước khi app thay DOM. `app:resume` chỉ mount những instance còn thiếu. `hydrateFragment(target)` gọi `App.ui.mount(target)` sau Metronic init.
- `ctx.signal`, `ctx.onCleanup(fn)`, `ctx.listen`, `ctx.onSocket`, `ctx.request`, `ctx.isActive` và `ctx.t`; mutation requests không bị tự hủy sau khi đã gửi (giữ idempotency/unknown-result); read-only requests hủy được cùng vòng đời.
- `App.ui.ensureAssets(name)`: whitelist asset `datatables`, `fullcalendar` dùng đường dẫn cố định trong `public/plugins/custom`, load CSS trước JS. Các lệnh song song dùng chung Promise, không tải trùng; timeout 12 giây; thất bại sẽ xóa promise để có thể chủ động thử lại. Không chấp nhận URL do người dùng/trang nhập. Không nạp mọi plugin trên mọi trang.
- `App.ui.isAbort(error)` phân biệt abort có chủ đích. Admin shell dùng `isStaleRequest` để không toast lỗi cancel/AbortError và không cập nhật DOM sau khi trang bị dispose; lỗi API thực vẫn hiển thị bình thường.
- Cập nhật danh sách `GLOBAL_SCRIPT_PATHS` để không chạy lại script registry khi AJAX render fragments. Giữ `KTComponents.init()`, `App.infiniteTable`, `App.toast`, `App.mountAddon`, `App.onPageCleanup` và `App.navigate` hiện tại.

## Cách dùng ở UI2–UI7

Đăng ký từ một file JavaScript shared, không đăng ký lại cùng tên mỗi lần chuyển trang.

```js
App.ui.register("my-feature", {
  selector: "[data-my-feature]",
  assets: ["datatables"], // chỉ khi bảng cần DataTables ở UI3
  mount(element, ctx) {
    const search = element.querySelector("[data-search]");
    ctx.listen(search, "input", () => {
      // UI-local event; listener được dọn tự động khi rời route.
    });
    return () => {
      // destroy plugin cụ thể: DataTable, Select2, Autosize, ...
    };
  }
});
```

**Không tự động** thay `App.infiniteTable` bằng DataTables: UI3 phải chọn rõ một state owner cho paging/sort/filter/observer. UI1 chỉ cung cấp lifecycle và asset guard. Các form/Toast/Tabs hiện tại được giữ nguyên, chuyển sang Metronic chuẩn ở UI2–UI5.

## Kiểm thử và giới hạn

- `node --test test/browser/ui1-component-registry.browser.test.js`: Chromium giả lập 20 lần re-enter, kiểm cleanup listener, 2 components share đúng một lần tải CSS/JS, whitelist chống tên không hợp lệ.
- `MONGO_URI=mongodb://127.0.0.1:27017/app_ci JWT_SECRET=<test-only> node --test test/browser/ui1-ajax-lifecycle.browser.test.js`: localhost MongoDB dùng DB `app_ci_ui1_lifecycle`; chạy 20 **điều hướng AJAX thực** giữa `/app` và `/wallet`, xác nhận 1 mount / 1 cleanup / 1 listener, preserved shell, không overflow, người dùng ẩn danh vẫn bị chuyển login. Không chạy bằng MongoDB production.
- Kiểm tra `test/browser/admin-modularization.test.js` cho granted reader/Admin lazy tab, kèm các frontend unit test và Fast CI.
- Không tự nhận các findings UI0 về OSINT/i18n/tab menu/installed addon/Datatables đã sửa. Chính xác UI2 xử lý tab navigation, UI3 xử lý table pagination, UI4–UI5 form/UI7 addon.
- 20 lần điều hướng là kiểm thử ở fixture VPS2, **không** thay thế browser QA production trong UI9; không chạy Full CI khi chưa yêu cầu.

## Rollback

Bỏ tag `/js/ui-components.js` trong `views/themes/default/container.ejs`, bỏ `App.ui.mount(target)` tại `hydrateFragment` và entry trong `GLOBAL_SCRIPT_PATHS`. Không có migration hoặc thay đổi dữ liệu, không ảnh hưởng các API.
