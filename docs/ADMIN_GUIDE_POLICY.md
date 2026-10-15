# Quy chuẩn bắt buộc: Hướng dẫn Hệ Thống và Hệ Thống Nâng Cao

**Hiệu lực:** Tất cả thay đổi tiếp theo trên repository \`isbase64/myapp\` có tác động đến Admin Dashboard → **Hệ Thống** hoặc **Hệ Thống Nâng Cao**.

## 1. Nguyên tắc không ngoại lệ

**Không coi một tính năng mới là hoàn tất nếu chưa có hướng dẫn sử dụng thật, đầy đủ tiếng Việt + tiếng Anh.** Điều này áp dụng cho cả:

- Tab/màn hình quản trị mới.
- Nút, hành động, trường cấu hình, trạng thái, loại task mới trong một tab đã tồn tại.
- Quy trình nguy hiểm mới (deploy/rebuild, xóa, thay khóa, phân quyền, storage, database, retention, migration, rollback...).
- Quyền, điều kiện, thông báo lỗi hoặc giới hạn vận hành có thay đổi.

Hướng dẫn không phải tooltip vài chữ. Phải mô tả chính xác code/UI đang chạy, không bịa thao tác, không viết placeholder hoặc chung chung.

## 2. Tự gắn nút hướng dẫn khi thêm một tab

- **Hệ Thống:** khai báo \`groups.system.tabs\` trong \`public/js/admin.js\`, có \`viewModules\` và renderer hợp lệ. Parent tự hiện nút **Hướng dẫn sử dụng** cho tất cả tab con được phép. Dữ liệu lấy từ \`system_guide.<id>\`.
- **Hệ Thống Nâng Cao:** khai báo tab trong mảng \`const tabs\` của \`public/js/core-platform.js\`, có grant backend và renderer hợp lệ. Nút hiện có tự mở \`/admin?tab=core&coreTab=guide&guide=<id>\`. Dữ liệu từ \`core_help.<id>\`.
- Không thêm menu theo cách đẩy động vào \`groups.system.tabs\`/ \`tabs.push\` không được công cụ kiểm tra nhận diện; nếu thay đổi kiến trúc registry, phải cập nhật checker và kiểm thử.
- Hướng dẫn chung **chỉ hiển thị những chức năng được cấp quyền** và không thực hiện hành động ghi. Dùng \`App.navigate\`, DOM \`textContent\`, i18n vi/en và Metronic 8.2.1; tránh hard-coded text trong JS.

Đường dẫn chung:

- \`/admin?tab=systemGuide\` và \`/admin?tab=systemGuide&guide=<id>\` cho Hệ Thống.
- \`/admin?tab=core&coreTab=guide\` và \`/admin?tab=core&coreTab=guide&guide=<id>\` cho Hệ Thống Nâng Cao.

## 3. Cấu trúc nội dung bắt buộc

Hệ Thống — \`locales/vi.json\` và \`locales/en.json\`, namespace \`system_guide.<id>\`:

| Trường | Nội dung |
| --- | --- |
| \`purpose\` | Mục đích, phạm vi, giới hạn |
| \`prerequisites\` | Quyền đọc/ghi, hệ thống phụ thuộc, cấu hình trước khi thao tác |
| \`controls\` | **Mỗi nút, tùy chọn, trường nhập, thao tác có tác động** và công dụng |
| \`steps\` | Ít nhất 6 bước từ A–Z, đúng thứ tự theo UI thực tế |
| \`scenario\` | Tình huống sử dụng thực tế trong QuangIT |
| \`verification\` | Ít nhất 3 cách xác minh status **cuối**, kết quả runtime thực |
| \`errors\` | Ít nhất 3 lỗi thường gặp, dấu hiệu và xử lý |
| \`safety\` | Rủi ro, backup/rollback, quyền/bảo mật và giới hạn không thể bảo đảm |

Hệ Thống Nâng Cao — namespace \`core_help.<id>\`:

| Trường | Nội dung |
| --- | --- |
| \`summary\` | Công dụng, giới hạn |
| \`prepare\` | Quyền, bước chuẩn bị |
| \`controls\` | Giải thích các nút và trường nhập (ít nhất 4) |
| \`states\` | Ý nghĩa các trạng thái, điều kiện đủ/chưa đủ (ít nhất 4) |
| \`steps\` | Thao tác theo thứ tự, ít nhất 8 bước |
| \`scenario\` | Kịch bản thực tiễn áp dụng QuangIT |
| \`check\` | Đối chiếu trạng thái/kết quả sau thao tác |
| \`fix\` | Ít nhất 3 tình huống lỗi và khắc phục |
| \`checklist\` | Ít nhất 4 câu hỏi/kiểm tra nghiệm thu |
| \`warning\` | An toàn, quyền, dữ liệu, backup và rollback |

Tất cả trường trên bắt buộc cả **vi** và **en**. Không dùng \`TODO\`, \`TBD\`, \`Coming soon\`, câu mẫu hoặc lặp một câu cho đủ ký tự. Sửa hướng dẫn đúng ID khi thay đổi một chức năng nằm trong tab cũ; không tạo topic mới cho từng nút nhỏ nếu không có màn hình riêng.

## 4. Gate tự động — không còn cập nhật danh sách test bằng tay

\`scripts/check-admin-guides.js\` đọc danh sách tab **ngay trong mã nguồn**, đối chiếu bản dịch ở cả hai locale, độ sâu và tính hiện diện của nút hướng dẫn/điều hướng an toàn. Được gọi từ \`scripts/check-project.js\`, nghĩa là:

- PR Fast CI: \`node scripts/ci-fast.js\` → \`scripts/check-project.js\` → guide contract.
- CI nhanh trên nhánh \`main\`: \`npm run check:static\` → guide contract.
- Kiểm thử/kiểm tra local: \`node scripts/check-admin-guides.js\` hoặc \`npm run check:static\`.

Một tab mới không có nội dung thật và đủ cả vi/en sẽ **FAIL CI** với ID cụ thể, không xuất bản mặc định một trang trắng và không dùng nội dung mẫu để đánh lừa kiểm thử.

\`test/unit/admin-guide-contract.test.js\` kiểm thử những tình huống bị từ chối: tab mới không tài liệu, thiếu ngôn ngữ, thiếu bước, thiếu checklist, mất nút giúp đỡ, cố chèn HTML không an toàn.

**Giới hạn quan trọng:** kiểm tra tự động phát hiện tab mới và chất lượng cấu trúc, nhưng **không thể tự đánh giá đầy đủ tính chính xác của mô tả so với nghiệp vụ**. Khi thêm nút/chế độ/luồng con vào tab hiện có, người triển khai và reviewer phải đối chiếu phần \`controls\`, \`steps\`, \`states\`, \`errors\` tương ứng; PR checklist là bước bắt buộc. Không dùng AI tự sinh hướng dẫn giả từ tên tính năng thay cho kiểm tra nghiệp vụ.

## 5. Quy trình chuẩn cho developer / Codex

1. Rà soát màn hình và API hiện có trước khi code, xác định \`id\`, grant và nhóm Hệ Thống/Hệ Thống Nâng Cao.
2. Thêm renderer/view và quyền backend; tránh hardcode quyền hoặc text trong frontend.
3. Viết hướng dẫn đầy đủ \`vi\` + \`en\` cho tab mới; nếu thêm action vào tab cũ, sửa nội dung guide hiện có.
4. Đối chiếu hướng dẫn trực tiếp với các nút, trạng thái, giới hạn và log thật. Với thao tác ghi, chỉ rõ xác nhận, kết quả \`queued\` vs \`success\`, impact và rollback.
5. Chạy \`node scripts/check-admin-guides.js\`, test liên quan, Fast CI; sửa cho tới khi pass.
6. Nghiệm thu hướng dẫn cùng chức năng mới: desktop/mobile 320/390px, light/dark, vi/en, Back/Forward, quyền admin/delegated, deep link đúng tab.
7. Merge khi CI bắt buộc PASS trên đúng head SHA; deploy theo chính sách dự án, kiểm health/readiness. **Không tự chạy Full CI**.

## 6. Bảo trì các tài liệu chuyên sâu

- Đối chiếu nguồn: \`docs/ADMIN_SYSTEM_USER_GUIDE.md\`, \`docs/ADMIN_CORE_USER_GUIDE.md\`.
- Mọi thay đổi nghiệp vụ quan trọng cần cập nhật cả hướng dẫn trong UI; nếu tài liệu Markdown mô tả thông số cũ, cập nhật chúng trong cùng PR.
- Khi thêm loại resource mới ở một tab (ví dụ loại task mới trong Cron hoặc action mới trong Repair), bổ sung phần \`controls\`, \`steps\`, \`errors\`, \`safety/warning\` liên quan; không chỉ thêm menu hoặc nút.
