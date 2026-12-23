# Giai đoạn 3 · 11 mục P3

Mốc đối chiếu là `606371f` sau PR #708. [19 mục P2](GD3_P2.md) và 11 mục dưới đây bao phủ 30 đường dẫn đã chọn. Các thư mục được giữ nguyên để bảo toàn thứ tự migration, cách tìm bài kiểm thử, đường dẫn tài nguyên và quyền sở hữu gói. Cảnh báo dựa vào số tệp hoặc số dòng vẫn có thể xuất hiện.

## Kết quả theo đường dẫn

| Mục | Đường dẫn | Kết quả |
|---|---|---|
| P3#001 | Thư mục gốc | Giữ 47 mục Git cấp gốc. Đã tìm thấy 24 đường dẫn JavaScript được gọi trực tiếp trong các lệnh npm. |
| P3#003 | `migrations/` | Kiểm thử đối chiếu ID, thứ tự và SHA-256 của 18 migration đã phát hành với kết quả của `discover()`. Cho phép thêm migration ở cuối. Không thực thi thay đổi dữ liệu. |
| P3#013 | `test/browser/` | 157 tệp kiểm thử JavaScript, trong đó CI chọn 155. Giữ cấu trúc phẳng. |
| P3#014 | `test/helpers/` | Phân tích cú pháp các tệp JS của bốn bộ thử và helpers bằng TypeScript. Cả 376 tham chiếu tĩnh tương đối tới 41 tệp helper đều phân giải được. Không tính đường dẫn tạo lúc chạy hoặc mã mẫu trong chuỗi. |
| P3#015 | `test/integration/` | 139 tệp kết thúc bằng `.test.js`, CI chọn 135. Tám tệp PHP, Python và CJS nằm ngoài bộ chọn Node. PR #708 đã thêm một tệp tích hợp và một tệp unit. |
| P3#016 | `test/unit/` | 477 tệp kiểm thử JavaScript, CI chọn 445. Bộ thử so sánh danh sách thực tế với toàn bộ cây thư mục, phát hiện cả bài vô tình bị chuyển xuống thư mục con. |
| P3#308 | `examples/addons/` | Đã tạo ZIP trong bộ nhớ và kiểm tra 64 gói gồm 19 mẫu công khai, 44 thành phần cũ và một gói thử. Đối chiếu manifest với tên thư mục và 39 thành phần thuộc 7 gói tổng hợp. |
| P3#309 | `examples/addons/developer-toolbox/assets/` | ZIP chứa 99 tệp. Cả 29 tài nguyên cục bộ đều nằm trong danh sách 35 tài nguyên khai báo và khớp từng byte với bản đóng gói. |
| P3#310 | `public/default/js/custom/documentation/forms/` | 19 script, kể cả tệp trong thư mục con, có mặt theo đường dẫn đã phát hành và biên dịch được. |
| P3#312 | `public/js/custom/utilities/modals/` | 27 script đã đối chiếu với `docs/RELEASE_MANIFEST.json` và kiểm tra cú pháp bằng `vm.Script` như nhóm biểu mẫu. |
| P3#318 | `examples/addons/developer-toolbox/assets/p2-security-vendor.js` | Đã dựng lại bằng esbuild từ `security-entry.js` và lockfile của [bộ đóng gói](../scripts/developer-toolbox-p2-advanced/README.md). Đầu ra khớp tệp Git và tệp trong ZIP. |

## Kiểm tra lại

- Dùng Node 22 và các phụ thuộc trong lockfile. Chạy `node --test --require ./test/helpers/env.js test/unit/ci-contract-scope.test.js test/unit/migration-readiness.test.js test/unit/addon-examples.test.js test/unit/metronic-navigation.test.js` và Fast CI.
- Hàm `listTestFiles(suite, true)` của [bộ chọn](../scripts/ci-test-files.js) trả về đúng danh sách dùng trên CI. Trước và sau thay đổi, bốn danh sách giống nhau, gồm 155 tệp browser, 135 integration, 445 unit và 1 e2e. Đây là đối chiếu danh sách. Thử đặt một tệp mẫu vào thư mục con của integration trong bản sao riêng đã làm kiểm thử báo thiếu đúng bộ.
- Bộ tích hợp chạy tuần tự theo `package.json`. [Cấu hình CI](../.github/workflows/full-ci.yml) dùng MongoDB riêng cho ứng dụng và ví, Redis riêng, các cổng cục bộ và tên cơ sở dữ liệu thử nghiệm. Giữ nguyên chính sách chạy thủ công. Không trỏ các lệnh tạo hoặc xóa dữ liệu kiểm thử tới Production.
- Trong bản sao tạm, vào `scripts/developer-toolbox-p2-advanced`, chạy `npm ci --ignore-scripts --no-audit --no-fund` rồi `npm run build:security`. So sánh với tệp đã phát hành bằng `cmp`. SHA-256 ở mốc trên là `05dd39ce52bd9c4e7d3628cb44a7fbde602043e0234a413c552384d148892f9b`.
- Nếu kiểm thử phát hiện sai lệch, kiểm tra tệp nguồn và đường dẫn trước khi thay đổi danh sách. Hoàn tác bằng cách đảo PR, không chạy rollback cơ sở dữ liệu cho thay đổi này.
