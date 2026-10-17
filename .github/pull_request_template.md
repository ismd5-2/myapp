## Phạm vi thay đổi

Mô tả chức năng, màn hình, API và ảnh hưởng thực tế.

## Checklist tài liệu quản trị — bắt buộc khi liên quan Hệ Thống / Hệ Thống Nâng Cao

- [ ] PR không thay đổi chức năng, nút, trường, trạng thái hay quy trình thuộc hai nhóm này (**N/A**) — hoặc hoàn thành các mục dưới.
- [ ] Khi có tab mới: khai báo chính thức trong `groups.system.tabs` hoặc `const tabs` của core; nút **Hướng dẫn sử dụng** và deep link tự hoạt động.
- [ ] Viết/cập nhật `system_guide.<id>` (8 mục) hoặc `core_help.<id>` (10 mục) **đầy đủ cả locales/vi.json và locales/en.json**.
- [ ] Với chức năng con trong tab cũ: cập nhật các nút, trạng thái, quy trình thao tác, lỗi, xác minh và cảnh báo tương ứng — không chỉ thêm code.
- [ ] Hướng dẫn đúng UI/API thực tế, không placeholder, không giả định `queued` = `success`, và có backup/rollback cho thao tác nguy hiểm.
- [ ] `node scripts/check-admin-guides.js`, bài test liên quan, Fast CI đạt; nghiệm thu mobile/desktop, vi/en, dark mode và quyền hạn.

Tài liệu quy chuẩn: `docs/ADMIN_GUIDE_POLICY.md`.

## Checklist bảng dữ liệu — nếu PR thêm/sửa bảng

- [ ] Dùng App.infiniteTable cho dữ liệu phân trang; ngưỡng 80% theo chính bảng, loader/retry Metronic, vi/en.
- [ ] Phân trang server-side/cursor cho danh sách lớn, reset bộ lọc/tìm kiếm/sort và tránh response cũ, gọi destroy khi rời trang.
- [ ] Bảng nhỏ dùng fallback 10 dòng hoặc ghi lý do ngoại lệ data-infinite-table=off; đánh giá virtualization nếu rất lớn.
## Kiểm thử / triển khai

Ghi commit SHA, các test liên quan, kết quả Fast CI và bằng chứng runtime nếu đã deploy. **Không chủ động chạy Full CI** trừ khi chủ dự án yêu cầu.
