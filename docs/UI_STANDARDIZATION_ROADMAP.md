# Roadmap chuẩn hóa UI/JavaScript theo Metronic 8.2.1

**Phạm vi:** Website, Admin, PWA/Mobile Web, các addon first-party. Android Native/Agent có kế hoạch riêng theo Jetpack Compose/XML. **Baseline UI0:** `main@22dc85c9`, 22/10/2026.

| Phase | Nội dung | Nghiệm thu tối thiểu | Trạng thái |
| --- | --- | --- | --- |
| UI0 | Quét toàn bộ first-party UI, lập manifest, mapping Metronic, xác minh các ứng viên, lập ma trận trình duyệt | 243 file; 234 vị trí component đã phân loại; addon manifest/bundle coverage và 5 audit tests; 18 addon main screens vi/en/light; API 10+8 / 25+10 và 80% representative; kết quả và findings bàn giao: [UI0_ACCEPTANCE_RESULT.md](UI0_ACCEPTANCE_RESULT.md) | **Hoàn tất audit; xem [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md)** |
| UI1 | Component registry/lifecycle, lazy assets, init/destroy, i18n, AJAX guard | Re-enter page 20 lần không listener/DOM leak, 401/403/nav fallback giữ nguyên | Chưa bắt đầu |
| UI2 | Metronic Nav/KTMenu/Drawer cho tab, toolbar, sidebar và navigation | Keyboard & ARIA, back/forward, deep-link, admin grants | Chưa bắt đầu |
| UI3 | DataTables, server-side query + infinite 80% | Scroll độc lập, sort/filter/cursor/retry, no duplicates; gắn Issue #104 | Chưa bắt đầu |
| UI4 | Forms: Autosize, Maxlength, Select2, date picker, masks, validation | Modal/async init, focus/validation, locale/timezone, teardown | Chưa bắt đầu |
| UI5 | Toasts, SweetAlert, Clipboard, Dropzone, image/editor | CSRF/recent-auth preserved, upload/copy/modal feedback UX, fallback | Chưa bắt đầu |
| UI6 | Admin Dashboard module-by-module | Website, SEO, Core Platform, DB manager, Android automation, Docker, analytics, users | Chưa bắt đầu |
| UI7 | User UI, PWA, addons | 320/390px, tablet, desktop, offline/focus/mobile footer, addon isolation | Chưa bắt đầu |
| UI8 | Visual polish & performance | CSS debt, KeenIcons, ApexCharts, skeleton, accessibility/perf baselines | Chưa bắt đầu |
| UI9 | Regression suite, CI guardrails, rollout evidence | Screenshot diff review vi/en light/dark, Fast CI, canary, runtime SHA/health, rollback | Chưa bắt đầu |

## Quy tắc giao hàng

- Mỗi phase chia PR theo nhóm màn hình; không merge thay đổi UI hàng loạt nếu thiếu browser acceptance.
- Danh sách phải đối chiếu [UI0 audit](UI_METRONIC_AUDIT.md), [inventory JSON](UI0_METRONIC_INVENTORY.json) và [component mapping](UI_COMPONENT_MAPPING.md). Quy tắc thao tác hiện tại ở [UI conventions](UI_CONVENTIONS.md) vẫn có hiệu lực.
- Ưu tiên UI1 → UI2 → UI3 → UI4 → UI5 trước khi nâng cấp tất cả Admin; không bắt buộc thay toàn bộ trong một lượt.
- Ghi `status` theo bằng chứng: STATIC SCANNED ≠ BROWSER ACCEPTED ≠ MERGED ≠ DEPLOYED.
- Giữ công việc đang diễn ra (BD1, Android Agent, observability) trên worktree/PR riêng; không sửa chồng hoặc chạy Full CI tự động.

## Chốt UI0 theo phạm vi điều chỉnh

UI0 audit/kiểm kê đã hoàn tất theo [UI0_CLOSEOUT.md](UI0_CLOSEOUT.md). Dừng và bỏ phần kiểm thử điện thoại còn lại theo yêu cầu người dùng. Findings runtime và ma trận private chưa đủ bằng chứng tiếp tục theo phase tương ứng; không coi là PASS và không yêu cầu sửa hết UI1–UI9 trong giai đoạn kiểm kê. Không có merge/deploy hoặc Full CI.
