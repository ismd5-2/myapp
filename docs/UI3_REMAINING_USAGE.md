# UI3 remaining views — usage / hướng dẫn

## Tiếng Việt

- Updates: quyền updates.read để xem. updates.write mới kiểm tra cập nhật, triển khai, rollback hoặc yêu cầu Full CI. Nút Làm mới khi tải lỗi chỉ đọc lại snapshot. Rời trang trước khi xác nhận/xác thực xong không gửi tác vụ. Tác vụ đã gửi vẫn có thể hoàn tất; mở lại trang để đối chiếu SHA/trạng thái.
- Release Smoke: Refresh/thử lại không chạy provider. Run cần system.write; không coi provider chưa cấu hình/tắt hay bằng chứng cũ là PASS. Danh sách provider/gate cố định; đây không phải lịch sử phân trang.
- Analytics: danh sách khách giữ phân trang hiện có. Chi tiết IP/visitor tải10 lượt/lô, tự nối khi cuộn80%; đổi chi tiết/đóng/rời trang hủy request đọc. Tổng chỉ phản ánh dữ liệu còn trong thời hạn lưu. Top Pages và các breakdown là snapshot có giới hạn, không phải toàn bộ dữ liệu thô.
- Configs: settings.read để xem; settings.write để sửa/xóa. Giá trị bí mật vẫn che; để trống khi sửa giữ nguyên giá trị cũ theo API hiện có.
- Wallet/Deposits/Shop/Affiliate: chỉ thao tác khi còn ở màn hình và xác nhận/xác thực thành công. Không tạo lại yêu cầu khi mất phản hồi; dùng cơ chế retry hiện có để tránh ghi tiền hai lần. Rời trang hủy đọc, không hủy giao dịch đã gửi.
- Addons: kiểm phiên bản/digest đang cài trong inventory. Mở trang rỗng không chứng minh phân trang bảng nội bộ hay provider thật. Kiểm thử fixture riêng với dữ liệu đủ trang và quyền trước khi nghiệm thu.

## English

- Updates: updates.read permits inspection. Checking versions, deploy, rollback and requesting Full CI require updates.write. Refresh in a read-error area only retries the snapshot. Departed confirmations/reauthentication cannot submit. Already submitted jobs may finish; reopen to reconcile SHA and status.
- Release Smoke: Refresh/retry does not run providers. Runs require system.write. Inactive/unconfigured providers and old evidence are not PASS. Providers/gates are fixed sets, not paginated history.
- Analytics: visitor directory keeps its existing server paging. IP/visitor details load10 visits per batch and append at80% scroll. Replacing/closing details or leaving cancels reads. Totals reflect retained data. Top Pages and breakdowns are bounded snapshots, not complete raw history.
- Configs: settings.read for inspection and settings.write for changes/deletion. Secret masking and the existing blank-value retention behavior remain.
- Wallet/Deposits/Shop/Affiliate: submit only while the view is active and confirmation/reauthentication succeeds. Reuse existing retry receipts after an unknown response instead of creating another money request. Leaving cancels reads, not already submitted transactions.
- Addons: use the installed version/digest inventory. An empty entry page does not certify internal paging or live providers. Verify populated tables and permission boundaries in an isolated fixture before acceptance.
