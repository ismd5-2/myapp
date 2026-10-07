# CSP & Browser Security Hardening

Core release: **1.35.0**

## Mục tiêu

P2 siết Content Security Policy cho các bề mặt nhạy cảm mà không phá Metronic 8.2.1, CAPTCHA hoặc luồng đăng nhập:

- /admin, /auth/* và /api dùng script policy chặt; admin/auth không còn cần unsafe-eval.
- Inline JavaScript bắt buộc trên admin/auth dùng nonce ngẫu nhiên theo từng request.
- Inline event handler bị chặn bằng script-src-attr 'none' trên policy chặt.
- CAPTCHA chỉ mở đúng nguồn Google reCAPTCHA / Cloudflare Turnstile cần thiết.
- Public appearance/custom code không được làm nới policy admin/auth.
- Public pages vẫn giữ tương thích hiện tại, nhưng chạy thêm policy report-only chặt để đo phần còn phải dọn.

## Kiến trúc

### 1. Policy theo khu vực

middleware/securityHeaders.js là điểm duy nhất tạo CSP.

**Admin/Auth**

- script-src dùng self + request nonce + report-sample và nguồn CAPTCHA khi cần.
- không unsafe-eval.
- không unsafe-inline trong script-src.
- script-src-attr 'none'.
- custom appearance sources không được nhập vào policy.

**Public**

- Enforce policy hiện vẫn giữ unsafe-inline cho script để không làm vỡ custom appearance cũ.
- unsafe-eval đã bị loại khỏi policy.
- Khi CSP_PUBLIC_REPORT_ONLY=on, server gửi thêm Content-Security-Policy-Report-Only không cho inline script để đo migration tiếp theo.

style-src unsafe-inline vẫn được giữ trong P2 vì Metronic/legacy style hiện còn phụ thuộc inline style. Đây là residual risk đã biết, không phải regression.

### 2. Nonce

Nonce được tạo bằng crypto.randomBytes(18) cho mỗi request strict và lưu tại req.cspNonce và res.locals.cspNonce.

services/view.js chuyển nonce qua legacyData(), nên toàn bộ EJS pipeline dùng chung một nguồn thay vì require/helper rải rác.

Các inline script cần thiết trong container/auth/footer config chỉ chạy khi nonce khớp policy của response.

### 3. CSP report collector

Browser gửi violation tới POST /api/security/csp-report.

Accepted content types:

- application/csp-report
- application/reports+json

Giới hạn body: **32 KB**.

Collector:

- bỏ query/hash khỏi document/source/blocked URL để tránh lưu token hoặc secret,
- aggregate theo fingerprint,
- giữ tối đa 200 fingerprint trong memory,
- sampled warning vào system logger ở count 1, 2, 4, 8... để tránh spam log.

Admin có thể đọc snapshot hiện tại qua GET /api/admin/system/csp-reports. Endpoint này vẫn đi qua auth/admin và rate limit hiện có.

## Biến môi trường

CSP_MODE=enforce

CSP_PUBLIC_REPORT_ONLY=on

CSP_EXTRA_SCRIPT_SRC=

CSP_EXTRA_STYLE_SRC=

CSP_EXTRA_CONNECT_SRC=

CSP_EXTRA_IMG_SRC=

CSP_MODE:

- enforce: policy chính được enforce.
- report-only: chỉ gửi CSP report-only, dùng khi cần điều tra compatibility.
- off: tắt CSP, chỉ dùng rollback khẩn cấp có kiểm soát.

CSP_PUBLIC_REPORT_ONLY=off chỉ tắt candidate report-only của public pages; không làm yếu enforce policy admin/auth.

## CAPTCHA

Khi CAPTCHA được bật trên login/register, CSP chỉ thêm:

- https://www.google.com/recaptcha/
- https://www.gstatic.com/recaptcha/
- https://recaptcha.google.com/recaptcha/ cho frame
- https://challenges.cloudflare.com

Không dùng wildcard domain.

## Regression

Unit coverage kiểm tra nonce source, không còn unsafe-eval, strict admin/auth không có unsafe-inline trong script-src, public enforce + strict report-only candidate, CSP report sanitization/aggregation và CAPTCHA source compatibility.

Chromium coverage mở thật:

- /auth/login
- /auth/register
- /admin?tab=users

Test thất bại nếu có CSP violation disposition enforce, inline script strict thiếu nonce, pageerror xuất hiện hoặc admin module không render.

## Rollback

Nếu một provider hoặc browser cũ gặp lỗi chưa dự kiến:

1. ưu tiên xác định violation qua CSP report/system log;
2. có thể tạm đặt CSP_MODE=report-only;
3. không thêm lại unsafe-eval vào source;
4. sửa nguồn/script/nonce rồi trả về CSP_MODE=enforce.

## Phần còn lại sau P2

P2 hoàn thành mục tiêu admin/auth. Public appearance vẫn cần một đợt migration riêng để loại toàn bộ inline script trước khi có thể bỏ unsafe-inline khỏi public enforce policy. Report-only candidate trong P2 chính là dữ liệu dùng cho bước đó.
