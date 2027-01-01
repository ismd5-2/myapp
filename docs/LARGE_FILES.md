# Rà soát dung lượng và độ dài mã nguồn

Mốc đối chiếu là `da60c373` của `ismd5-2/myapp`. Trong 6.992 tệp Git quản lý có 2.196 tệp mã nguồn, 1.067 tệp kiểm thử, 702 tệp thư viện và gói dựng sẵn, 478 tệp dữ liệu và cấu hình, 349 tài liệu cùng 2.200 tài nguyên khác. Tổng dung lượng đầu vào là 157.509.259 byte.

Đếm số dòng vật lý, kể cả dòng trống và chú thích. Xếp mẫu giao diện và CSS cùng mã nguồn. Tách riêng các bộ kiểm thử, thư mục vendor, thư viện đóng gói, mã nén, tệp dịch và dữ liệu. Dùng mốc 1.000 dòng để rà soát và ưu tiên các tệp JavaScript từ 2.000 dòng có nhiều nhóm chức năng độc lập. Các mốc này chỉ dùng cho lần rà soát này.

| Số tệp mã nguồn | Trước | Sau |
| --------------- | ----: | --: |
| Từ 1.000 dòng   |    62 |  59 |
| Từ 1.500 dòng   |    24 |  20 |
| Từ 2.000 dòng   |    10 |   2 |
| Từ 100 KiB      |     7 |   2 |

## Cách chia chức năng

Các đường dẫn giao diện Admin bên dưới tính từ `admin-assets/js/`. Hai cột số dòng chỉ đo tệp gốc. Phần mã tách ra vẫn nằm trong repository.

| Tệp                        | Trước |   Sau | Chức năng đã tách                                                                              |
| -------------------------- | ----: | ----: | ---------------------------------------------------------------------------------------------- |
| `core-platform.js`         | 3.329 |   462 | Chín tab có tệp riêng trong `core-platform-*.js`, dùng chung điều hướng và xử lý khi rời trang |
| `layout-editor.js`         | 2.941 | 1.958 | Lịch sử, mã nguồn, trang và menu, tài nguyên, trang hệ thống và duyệt xuất bản                 |
| `admin/system.js`          | 2.908 |   165 | Cron, sao lưu, nhật ký hệ thống và kiểm toán                                                   |
| `routers/admin.js`         | 2.759 |   487 | Đăng ký riêng API người dùng, sao lưu, Cron, tác vụ, cập nhật, email và kiểm toán              |
| `admin-updates.js`         | 2.431 | 1.645 | Điều phối CI và trung tâm phát hành                                                            |
| `public/js/scripts.js`     | 2.392 | 1.966 | Biểu mẫu xác thực vào `auth-forms.js`, menu hành động vào `ui-feedback.js`                     |
| `services/urlBlocklist.js` | 2.209 | 1.595 | Quy tắc, thao tác hàng loạt, chính sách và đồng bộ với nhà cung cấp                            |
| `admin/code-editor.js`     | 2.192 | 1.732 | Duyệt, theo dõi và xuất bản thay đổi mã                                                        |
| `admin/website.js`         | 1.970 |   647 | Cài đặt website và thông báo                                                                   |

## Dung lượng JavaScript theo màn hình

Cộng số byte của các tệp thay đổi cần nạp khi mở trực tiếp từng màn hình với bộ nhớ đệm trống. Cột gzip nén từng tệp riêng ở mức 6. Trừ hàng cuối, mỗi phép tính đều gồm `admin.js` cùng các tệp trong bảng. Các tài nguyên giữ nguyên, từ điển, phản hồi API và chi phí tạo kết nối nằm ngoài phép tính.

| Màn hình và nhóm tệp                                                                   | Byte trước | Byte sau | Gzip trước | Gzip sau | Giảm sau nén |
| -------------------------------------------------------------------------------------- | ---------: | -------: | ---------: | -------: | -----------: |
| Sức khỏe hoặc lịch sử email, `admin/system.js`                                         |    157.133 |   36.282 |     35.762 |    9.546 |        73,3% |
| Cron, chuyển từ `admin/system.js` sang `admin/system-cron.js`                          |    157.133 |   78.561 |     35.762 |   19.630 |        45,1% |
| Sự cố, `admin/security.js`, `core-platform.js` và tệp mới `core-platform-incidents.js` |    170.905 |   77.955 |     38.309 |   20.098 |        47,5% |
| SMTP, `admin/website.js`                                                               |    117.198 |   57.438 |     27.891 |   15.061 |        46,0% |
| Trang không có biểu mẫu xác thực, `public/js/scripts.js` và `public/js/ui-feedback.js` |    108.956 |   97.052 |     29.136 |   26.797 |         8,0% |

Một số tab cần thêm yêu cầu HTTP ở lần mở đầu. Trình duyệt dùng lại script trong cùng phiên bản. Dịch vụ dịch lưu các chuỗi và đường dẫn đã phân tích từ mã tĩnh trong bộ nhớ tiến trình. Nó vẫn chọn khóa và kiểm tra quyền cho từng yêu cầu. Khi thử trên cùng mười tệp công khai với Node 22, hai phiên bản cùng trả về 151 khóa. Trung vị thời gian chọn khóa sau 5 lần làm nóng và 60 lượt đo xen kẽ giảm từ 5,54 xuống 1,84 ms trên máy thử. Cần đo riêng tốc độ tải trang trên mạng thực.

## Số liệu trên trình duyệt

Dùng Chromium với tài khoản Admin thử nghiệm tiếng Việt, cửa sổ 1.280 × 850 và tắt bộ nhớ đệm. Mở trực tiếp từng màn hình trong phiên mới. Cộng `decodedBodySize` của các lượt tải script dưới `/api/admin/assets/js/` sau khi trang ngừng gửi yêu cầu. Mỗi bên đo một lần, trên hai commit `4e41ce1c` và `d42fa4bb`. Các số dưới đây bao gồm cả tệp Admin không đổi. Chúng không bao gồm mã công khai, từ điển, CSS hay API.

| Màn hình          | Số script trước → sau | Byte trước | Byte sau |  Giảm |
| ----------------- | --------------------: | ---------: | -------: | ----: |
| Sức khỏe hệ thống |                 9 → 9 |    275.341 |  154.490 | 43,9% |
| Lịch sử email     |                 8 → 8 |    264.762 |  143.911 | 45,6% |
| Cron              |                 7 → 7 |    239.129 |  160.557 | 32,9% |
| Sao lưu           |               11 → 11 |    378.885 |  287.832 | 24,0% |
| Sự cố             |               12 → 13 |    337.617 |  244.667 | 27,5% |
| SMTP              |                 7 → 7 |    199.194 |  139.434 | 30,0% |
| Cài đặt website   |                9 → 10 |    218.890 |  197.875 |  9,6% |
| Studio            |               14 → 15 |    474.690 |  354.081 | 25,4% |
| Cập nhật          |                9 → 11 |    365.783 |  245.783 | 32,8% |

## Những tệp cần xem xét tiếp

- `scripts/nginx-manager-host.py` dài 2.432 dòng. Công cụ được triển khai độc lập trên máy chủ. Việc tách cần kiểm tra cả cách cài đặt, quyền thực thi và khôi phục phiên bản trước.
- `android/notifyvn/app/src/main/java/com/ismd5/notifyvn/MainActivity.kt` dài 2.399 dòng. Nên tách theo màn hình trong đợt Android riêng có build và kiểm tra vòng đời Activity.
- `services/backup.js` dài 1.897 dòng. Ưu tiên tách xử lý kho lưu trữ khi có thể chạy cả luồng tạo bản sao và khôi phục trên hệ thống thử.
- Hai gói DataTables trong `public/default/plugins/custom/datatables/` và `public/plugins/custom/datatables/` lần lượt chiếm 2.483.594 và 2.473.853 byte. Chúng khác kích thước. Kiểm tra phiên bản, trang sử dụng và bộ dựng trước khi hợp nhất. Giữ nguyên các gói bên thứ ba và hai từ điển `locales/vi.json`, `locales/en.json` để bảo toàn dữ liệu nguồn.
