# Internet Utilities — 40 chức năng / 8 Tiện ích

40 chức năng Internet được hợp nhất thật thành 8 Tiện ích cài đặt. Admin chỉ cài/bật/tắt/phân quyền 8 Tiện ích; các mã cũ như `uptime-monitor`, `dns-ssl-monitor`, `domain-dns`... chỉ còn là module nội bộ phục vụ build/migration, không còn là addon cài độc lập.

## Phần 1
1. `domain-dns` — Domain & DNS
2. `ssl-checker` — SSL Checker
3. `ip-lookup` — IP Lookup
4. `ping-tcp` — Ping / TCP Check

## Phần 2
5. `http-status` — HTTP Status Checker
6. `http-headers` — HTTP Header Viewer
7. `uptime-monitor` — Website Uptime Monitor
8. `port-checker` — Port Checker

## Phần 3
9. `redirect-tester` — URL Redirect Tester
10. `url-codec` — URL Encoder / Decoder
11. `json-tools` — JSON Tools
12. `base64-tools` — Base64 Tools

## Phần 4
13. `hash-generator` — Hash Generator
14. `uuid-generator` — UUID / NanoID Generator
15. `password-generator` — Password Generator
16. `jwt-decoder` — JWT Decoder

## Phần 5
17. `timestamp-converter` — Timestamp / Timezone Converter
18. `cron-expression` — Cron Expression Tool
19. `regex-tester` — Regex Tester
20. `code-formatter` — HTML/CSS/JS Formatter & Minifier

## Phần 6
21. `markdown-editor` — Markdown Editor
22. `text-tools` — Text Tools
23. `image-tools` — Image Tools
24. `favicon-generator` — Favicon Generator

## Phần 7
25. `qr-studio` — QR Studio 1.4: Event/Calendar QR + tạo hàng loạt tối đa 25 Link/Text QR
26. `webhook-tester` — Webhook Tester: endpoint tạm `/share/webhook/<slug>`, custom URL, 1/7/30 ngày, tối đa 100 event
27. `request-builder` — Request Builder / Mini Postman: HTTP methods, headers/body, redirect, timing, SSRF protection
28. `email-tools` — Email Tools: cú pháp, MX, SPF, DMARC, MTA-STS; không gửi mail hoặc dò mailbox

## Phần 8
29. `meta-checker` — Meta Tag / Open Graph Checker: title/description/canonical/favicon, Open Graph, Twitter Card, SEO/security headers và preview ảnh
30. `robots-sitemap` — Robots.txt & Sitemap Checker: crawler groups, Allow/Disallow/Crawl-delay, sitemap khai báo, URL mẫu và sitemap index/urlset
31. `technology-detector` — Website Technology Detector: CMS/framework/server/CDN/frontend/analytics theo dấu hiệu công khai, kèm evidence + confidence thay vì khẳng định tuyệt đối
32. `user-agent-parser` — User-Agent Parser: browser/version, OS/version, mobile/tablet/desktop, engine, architecture; chạy hoàn toàn client-side

## Phần 9
33. `subnet-calculator` — IP/Subnet Calculator: IPv4/CIDR, subnet mask, network, broadcast, host range và host count; chạy hoàn toàn client-side
34. `dns-ssl-monitor` — DNS/SSL Monitor: theo dõi A/AAAA/NS + chứng chỉ, scheduler 5–1440 phút, lịch sử và notification khi thay đổi/lỗi/phục hồi/hết hạn
35. `website-screenshot` — Website Screenshot: xác thực URL công khai bằng transport SSRF-safe rồi tạo desktop preview qua image.thum.io
36. `source-viewer` — Website Source Viewer: tải tối đa 512 KiB source HTTP/HTTPS công khai, hiển thị text-only, copy/download và không thực thi script

## Phần 10
37. `share-clipboard` — Share Clipboard: text hoặc file nhỏ, custom URL, mật khẩu, hết hạn và tải QR để mở nhanh trên thiết bị khác
38. `temporary-file-share` — Temporary File Share: file tạm tối đa 10 MiB, custom URL, mật khẩu, thời gian hết hạn và giới hạn lượt tải
39. `pastebin` — Pastebin riêng: code/text riêng tư hoặc public, custom URL, mật khẩu, thời hạn và hiển thị syntax an toàn bằng DOM/textContent
40. `internet-toolbox` — Internet Toolbox Dashboard: tìm kiếm toàn bộ tiện ích đã bật, nhóm theo danh mục, yêu thích và lịch sử dùng gần đây lưu localStorage

## Kiến trúc hợp nhất thật

Sau migration, collection `addons` chỉ giữ các Tiện ích hợp nhất; các addon thành phần cũ được backup rồi xoá registration/package cũ. Dữ liệu nghiệp vụ của các module native được giữ nguyên collection/namespace để không mất lịch sử monitor, QR, webhook, share...

1. **Domain, DNS & Network** — 1 addon `domain-network`: Domain/DNS, SSL, IP, Ping/TCP, HTTP status/headers, port, redirect và subnet.
2. **Website Monitor** — 1 addon `website-monitor`: Uptime Monitor + DNS/SSL Monitor.
3. **Developer Toolbox** — 1 addon `developer-toolbox`: URL/JSON/Base64, hash/UUID/password/JWT, timestamp/cron/regex/formatter, Markdown/Text và User-Agent.
4. **Media & QR Studio** — 1 addon `media-studio`: Image Tools, Favicon Generator và QR Studio.
5. **API & Email Tools** — 1 addon `api-tools`: Webhook Tester, Request Builder và Email Tools.
6. **Website Inspector** — 1 addon `website-inspector`: Meta/OG, robots/sitemap, technology detector, screenshot và source viewer.
7. **Quick Share** — 1 addon `quick-share`: Share Clipboard, Temporary File Share và Pastebin.
8. **Internet Toolbox** — addon `internet-toolbox`: dashboard tìm kiếm/yêu thích/lịch sử.

`Website Monitor` vì vậy có đúng **một manifest, một bản ghi Addon, một trạng thái cài đặt, một switch bật/tắt và một trang Tiện ích**. Uptime và DNS/SSL chỉ là tab/chức năng bên trong nó.

Các test package kiểm tra trực tiếp ZIP composite và bắt buộc module thành phần không xuất hiện trong catalog cài đặt.

Nhóm **Domain, DNS & Network** và **Website Inspector** vẫn có chế độ nhập một domain/URL để chạy nhiều phép kiểm tra trong cùng một lần dùng.

## Quy ước chung

- Giao diện Bootstrap Metronic, mobile-first và dùng `btn-sm`.
- Từ 3 thao tác trở lên dùng `App.actionMenu()`.
- Kết quả thao tác dùng `App.toast()`; xác nhận nguy hiểm dùng `App.confirm()`; từ 3 thao tác trở lên dùng menu thả xuống.
- Tool mạng phía server phải chặn localhost/private/reserved network trước khi kết nối.
- Response dùng chuẩn `res.apiSuccess()/res.apiError()`.
- Route/service/model/middleware/JavaScript thuộc gói addon; khai báo `native` và `display` trong manifest. Lõi dùng `services/addons/native.js` để nạp khi bật, không import addon trong `routers/index.js` hoặc `services/index.js`. Xem `ADDONS.md`.
- Mỗi phần đi qua CI riêng; CI PASS thì tự động squash-merge.
