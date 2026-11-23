# Quản lý SEO — core 1.62.0

Ngày đối chiếu: 2026-10-13. Vào **Admin → Website → SEO** hoặc /admin?tab=seo.

## Cấu hình và xuất bản

- Tổng quan: bật bộ quản lý, xem số trang, bản xuất bản và mở website/robots/sitemap.
- Toàn site: tên, title/template {title}/{siteName}, description, keywords, tác giả, ảnh chia sẻ, Twitter card/site, index/follow/max-image-preview, title/description Việt–Anh.
- Từng trang công khai: URL chính xác, metadata, canonical, Open Graph, sitemap/index/follow, lastmod, hreflang và JSON-LD. Tìm kiếm/phân trang, sửa/xóa/xem trước. Không tự tạo trang HTML khi thêm SEO.
- Robots: quy tắc User-agent/Allow/Disallow/Crawl-delay; Sitemap được thêm từ origin tin cậy. Sitemap XML chỉ chứa root/trang đã khai báo có index, được đưa vào sitemap và canonical trỏ về chính nó; loại nguồn redirect.
- Chuyển hướng nội bộ chính xác 301/302/307/308. Có thể chỉnh trực tiếp từng quy tắc và kiểm tra HTTP/Location đang phục vụ từ tab Chuyển hướng. Đích có thể là đường dẫn nội bộ công khai (kể cả trang chia sẻ và tiện ích) hoặc URL ngoài website HTTP(S) do quản trị viên lưu và xuất bản. Đích nội bộ phải trả HTML 200 khi truy cập ẩn danh. Kiểm tra xuất bản không truy cập URL ngoài website. Chặn vòng lặp nội bộ, chuỗi quá 10, đường dẫn quản trị, tài khoản và API nội bộ.
- Xác minh: marker Google/Bing/Yandex/Pinterest và tệp Google tên hợp lệ, nội dung cố định. Liên kết Search Console/Bing Webmaster để quản trị thuộc tính ở nhà cung cấp.
- Schema: WebSite, Person/Organization/LocalBusiness, name/logo/sameAs; JSON-LD tùy chỉnh từng trang. Dữ liệu phải phản ánh nội dung thực, không bảo đảm rich result.
- Công cụ: kiểm tra HTTP/title/description/canonical/robots/H1/alt/OG/Twitter/lang/JSON-LD của HTML công khai thật, kiểm robots/sitemap, xuất/nhập JSON cấu hình.
- Lịch sử: giữ 20 bản xuất bản, phục hồi vào bản nháp. Nhập/phục hồi không tự áp dụng lên trang công khai.

Lưu nháp → xem trước → xuất bản. Lưu không sửa bản công khai. Xem trước cần trang HTML công khai trả 200 và có thể kiểm tra trang gốc khi chuyển hướng SEO cũ vẫn đang áp dụng; bằng chứng HMAC hết hạn sau 5 phút, ràng buộc tài khoản/phiên đăng nhập/revision/nội dung nháp đã lưu. Xuất bản yêu cầu recent-auth, xác nhận và kiểm các trang/đích cuối redirect thực sự công khai; HTTP redirect/login/404/non-HTML không đạt. Cấu hình OFF có thể được xuất bản để trở về metadata gốc. Mặc định OFF, không tự thay SEO khi nâng cấp.

Cùng một revision chỉ một thao tác cập nhật thành công. Request ID có receipt giới hạn 20 để retry không ghi trùng; actor/action/input phải khớp. Mongo transaction cập nhật singleton + audit đồng thời; audit lỗi thì rollback. Socket seo:changed giới hạn seo.read, giữ bản nháp chưa lưu và báo cập nhật từ phiên khác; không polling. Xem trước chỉ hiển thị mô phỏng search/social và mã head, không thực thi HTML nhập.

## Phạm vi và giới hạn

Metadata được chèn phía máy chủ vào HTML trang công khai đã quản lý, gồm homepage core và standalone addon. Thay title/canonical/meta/hreflang cũ, giữ scripts/styles và body gốc. JSON-LD escape ký tự đóng script và dùng CSP nonce. Khi OFF giữ metadata gốc và robots/sitemap baseline 1.61.0. Marker meta chỉ áp dụng khi ON; tệp xác minh đã xuất bản có thể phục vụ khi OFF.

Không đưa API, admin, auth, setup, profile, settings, wallet, shop, affiliate, /r, files, notes, share, addons hoặc tài nguyên vào quản lý/sitemap. Giữ quyền truy cập hiện có; private URLs luôn noindex/nofollow. Origin lấy site_url/APP_URL HTTP(S) không credential, không lấy Host của khách.

Bộ kiểm tra chỉ gọi path của site với DNS public được ghim; không nhận URL bên ngoài, cookie/Authorization, không theo redirect, timeout 8 giây/request, response tối đa 1 MiB. Publish kiểm từng nhóm 5, tổng thời gian kiểm tối đa 20 giây; quá hạn không cập nhật bản công khai. Trang chỉ tồn tại dưới proxy ngoài app nhưng app không phục vụ sẽ không tự nhận metadata.

Tối đa 100 trang, 100 redirect, 128 KiB cấu hình, 16 KiB JSON-LD/trang và chiều sâu 12. Điểm SEO là checklist nội bộ, không phải điểm/thứ hạng Google. Keywords không bảo đảm thứ hạng. Không gọi Google Indexing API cho website thông thường, không tự giả lập index hoặc số liệu Search Console. Sau khi xuất bản, gửi sitemap/kiểm tra URL trong Search Console nếu cần; Google quyết định crawl/index.

## Phân quyền và vận hành

seo.read: xem cấu hình/lịch sử, preview, kiểm trang/robots/sitemap, export/validate. seo.write: lưu, phục hồi, xuất bản; publish thêm recent-auth. API chuẩn tại /api/admin/seo, CSRF/rate limit/no-store. Admin có quyền mặc định; tài khoản phân quyền cấp đọc/ghi theo nhu cầu.

Dữ liệu mới: collection siteseos singleton site, gồm draft/published/revision/history/receipts và thông tin cập nhật. Giữ collection này cùng auditlogs trong backup Mongo, giữ JWT_SECRET khi di chuyển. Không thêm dependency, biến môi trường, port hoặc migration. Dùng replica set transaction hiện có.

Rollback mã về 1.61.0 bỏ sử dụng collection mới nhưng giữ dữ liệu. Muốn trở về metadata gốc trên 1.62.0: OFF → Lưu nháp → Xem trước → Xuất bản. Không xóa collection để phục hồi một phiên bản.

## Kiểm chứng

Test liên quan gồm validation/rendering/SSRF/proof/permissions, HTTP + Mongo thật (CAS/replay/recent-auth/CSRF/audit rollback/public output/history/noindex), Chromium Việt–Anh 390/1280 (form thật/cancel/publish/reader/realtime conflict/import/XSS). Fast CI và CI/deploy/runtime exact SHA là gate riêng; evidence cuối ghi tại PR phát hành. Không dispatch Full CI khi không có yêu cầu.
