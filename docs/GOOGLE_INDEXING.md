# Google indexing — 1.61.0

Trang chủ quangit.pro hiện là Profile công khai của Nguyễn Thành Quang. Khi kiểm tra trước thay đổi, root trả HTTP200, có title/description, không noindex; robots.txt và sitemap.xml trả404. Thiếu robots không tự động chặn index, nhưng sitemap giúp Google khám phá URL.

robots.txt cho crawl và khai báo sitemap theo origin tin cậy. sitemap.xml chỉ chứa origin + /, chưa bao gồm đường dẫn cần đăng nhập, affiliate/referral hoặc URL addon chưa đánh giá. Canonical HTTP Link root bỏ query UTM và không phụ thuộc Host của request. Không thay nội dung Profile do người dùng tự xuất bản.

Các đường dẫn API/admin/auth/setup/profile/settings/wallet/shop/affiliate/r nhận X-Robots-Tag noindex/nofollow. Chúng vẫn được bảo vệ bằng auth/permission như trước. Robots không chặn crawl các đường dẫn này để Google có thể đọc noindex; robots không thay bảo vệ dữ liệu.

Cấu hình optional google_search_console_verification (type string, không cần public) chứa đúng tên tệp Google cấp, ví dụ google0123456789abcdef.html. Router chỉ phục vụ đúng tên đã cấu hình (8–64 ký tự hex), nội dung google-site-verification: tên-tệp; không phục vụ tên khác, path tùy ý hoặc HTML người dùng. Đây là marker chứng minh quyền sở hữu, không là mật khẩu/OTP. Không tự nhập giá trị thật khi chưa được chủ tài khoản cung cấp.

Search Console:
1. Đăng nhập tài khoản Google của chủ website, thêm URL-prefix https://quangit.pro/.
2. Chọn xác minh HTML file; cấu hình đúng tên tệp được Google cấp rồi mở URL đó để đối chiếu nội dung trước khi bấm Verify.
3. Sau khi xác minh, Sitemaps → gửi https://quangit.pro/sitemap.xml.
4. URL Inspection → https://quangit.pro/ → Test live URL → Request indexing.
5. Theo dõi Page Indexing/URL Inspection. Không coi sitemap submitted hoặc HTTP200 là đã index. Không có thời gian hay thứ hạng bảo đảm.

Giữ marker xác minh trong configs khi backup/restore/deploy. Không thêm env/dependency/port/migration. Kiểm tra Googlebot-UA/anonymous HTTP root, robots, sitemap, canonical và noindex trước công bố; GitHub CI/main/pipeline/runtime là gate riêng. Full CI chỉ theo yêu cầu.

Nguồn chính thức: https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap ; https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls ; https://support.google.com/webmasters/answer/9008080

VPS2 acceptance: targeted HTTP 1/1 PASS; Fast CI 632/632 PASS, 0 FAIL/0 SKIP; syntax/format/static/hygiene PASS. Exact-head CI/main/pipeline/runtime results ghi riêng trong PR phát hành. Search Console chưa xác minh/gửi yêu cầu, không coi deployed là đã index.

## Search Console acceptance — 2026-10-13 (Asia/Ho_Chi_Minh)

Thuộc tính https://quangit.pro/ tự xác minh qua nhà cung cấp tên miền sau khi chủ tài khoản đăng nhập. Không cần thêm config marker HTML; không thay/xóa DNS đã xác minh.

URL Inspection trang chủ báo URL nằm trên Google / Trang đã lập chỉ mục. Yêu cầu cập nhật chỉ mục đã được chấp nhận, URL vào hàng đợi ưu tiên; không gửi lặp lại. Đây là xác nhận từ Google, khác với HTTP200 của ứng dụng.

Sitemap đã được gửi. Báo cáo đầu tiên ghi Không thể tìm nạp; Google Live Test lúc 00:56 xác nhận crawl allowed Có, page fetch Thành công. Origin log cũng ghi Googlebot thực tải robots/sitemap HTTP200 và Google-InspectionTool tải root HTTP200. Đã gửi lại một lần sau Live Test; trạng thái xử lý sitemap cần kiểm riêng, không coi HTTP200 hoặc submitted là Success.

Baseline kỹ thuật PR #13: core1.61.0, runtime f04ec0907574974e2f7cd2595f651fe8219f3015, Fast CI632/632; exact-head/main/deploy/health/readiness và Googlebot-UA smoke PASS. Evidence cuối (bao gồm sitemap report) nằm trong PR #13 và PR hồ sơ acceptance. Full CI không chạy.
