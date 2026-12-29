# Trung tâm phòng thủ · 1.187.0

Vào **Hệ thống nâng cao → Hạ tầng & phòng vệ → Trung tâm phòng thủ** hoặc mở `/admin?tab=defense`. Quyền `security.read` cho phép xem và lọc.

- **Tổng quan** hiển thị dữ liệu của tiến trình có tên dưới tiêu đề biểu đồ. Chọn số yêu cầu mỗi giây, điểm đe dọa hoặc tỷ lệ lỗi. Biểu đồ dùng tối đa 60 cửa sổ đã hoàn tất, mỗi cửa sổ khoảng 10 giây. Chỉ số tức thời có thể khác mẫu cuối. Điểm tối đa là 200. Chọn thẻ điểm để mở nhật ký hoặc thẻ IP cách ly để mở danh sách. Nếu mất kết nối, dùng **Làm mới**. Phòng thủ khẩn cấp cần cả `security.write` và `settings.write`.
- **Sự kiện** kết hợp từ khóa hoặc mã yêu cầu với mức độ và thời điểm tạo. Khoảng 1 giờ, 24 giờ hoặc 7 ngày được tính lùi từ lúc máy chủ nhận truy vấn. Với bản ghi gộp, xem thêm thời điểm xuất hiện gần nhất trong nội dung.
- **IP cách ly** chỉ liệt kê bản ghi còn hạn. Chọn nguồn thủ công hoặc tự động và chế độ đang áp dụng. Chọn một IP để xem lịch sử. Chiều ngược lại giúp kiểm tra địa chỉ nào trong nhật ký vẫn đang cách ly. Tra cứu này thay bộ lọc của bảng đích. Dấu × bỏ riêng IP, **Xóa bộ lọc** xóa cả từ khóa và các lựa chọn. Không cần thực hiện thao tác ghi.
- **Chính sách** tập hợp thiết lập tự động, Cloudflare, giới hạn request và so sánh tỷ lệ lỗi trước và sau thay đổi. Các thao tác ghi vẫn yêu cầu quyền tương ứng và xác thực gần đây.
- **[Danh sách chặn URL](URL_BLOCKLIST.md)** giữ các quy tắc theo hostname và cơ chế đồng bộ hiện có.

## Read API

The existing `GET /api/admin/security-defense/events` endpoint accepts optional `level` (info, suspicious, attack, critical, recovery) and `period` (1h, 24h, 7d) filters. Time ranges refer to `createdAt` on the server. The existing `GET /api/admin/security-defense/quarantines` endpoint accepts `source` (automatic, manual) and `mode` (local, managed_challenge, block). Both match an exact IPv4 or IPv6 address in `ip` and combine it with `q` before the count, page or cursor query. For IPv4 they also check the IPv4-mapped form (for example, `::ffff:192.0.2.1`) retained by some event logs. Invalid selections return HTTP 400.

The release needs no schema change, new dependency or configuration. Roll back through the existing release pipeline. The earlier UI continues to read the same unfiltered endpoints.

# Security Defense repair — 1.70.1

This increment fixes the six findings in the 2026-11-03 review. It does not enable defense or change existing thresholds, allowlists, credentials, or Cloudflare policy.

## Runtime semantics

- Disabled bypasses local enforcement/collection. With the center enabled and automatic local actions off, traffic is observed and manual quarantine still applies. Cloudflare Auto Under Attack remains an independent policy; turn it off as well for observation-only operation.
- IP quarantine is durable in Mongo. The existing Core Cache Redis invalidation/rebuilder propagates changes; a five-second server reconcile recovers missed messages, memory-only deployments and reconnects. The UI shows sync freshness and process identity. RPS, score and baseline remain process-local; they are not cluster totals.
- Cache loads swap atomically and cannot overwrite a newer local write. A stale sync indicator is not proof enforcement has converged; verify each serving backend.
- Per-IP OperationLock leases serialize create/renew/release. Revision CAS protects against obsolete cleanup; automatic expiry rechecks current expiry. Normalized IPv6 input addresses equivalent spellings consistently.
- Throttle deadlines survive ten-second score windows. When automatic local actions are enabled, a flagged IP receives429 until its deadline; Retry-After reflects remaining seconds. Turning automatic local actions off stops automatic throttle but retains manual quarantine.
- Decisions retain the recently completed threat window for ten seconds instead of evaluating only a just-reset empty window. Late responses update their original request window. Cloudflare recovery still requires the configured stable period. A monotonic durable last-threat timestamp prevents a quiet node from automatically restoring the zone while another node recently detected a threat.
- Provider/config mutations use the existing shared OperationLock. App-owned Under Attack is confirmed by provider read-back. Durable pending/unknown/error state is separate from observed level and ownership. A later external level change is preserved; a pre-existing external Under Attack is not adopted.
- IP edge intent, UUID ownership note and original zone are persisted before POST. Unknown outcomes retain the quarantine and local enforcement; reconciliation looks up only the exact ownership note before creating again. Failed attempts retry after60seconds. Failed cleanup preserves the record; provider404 deletion is idempotent. Unrelated rules are never adopted/deleted.
- Clearing a token, disabling integration or changing zone is rejected while owned rules or pending Under Attack actions remain. Release/resolve these first. Legacy rule records without a zone use their existing configured zone; historical missing ownership cannot be reconstructed.
- Provider deadlines cover fetch and response body; response size is bounded512KiB. Server evaluations cannot overlap; periodic quarantine refresh remains independent of slow provider work. Confirmed ownership cleanup also looks up duplicate rules carrying the same intent note. Shared sockets and existing security.read/write, CSRF, device trust and audit remain in place.

## Operations

Deploy through the normal exact-head GitHub CI/main deployment. Schema additions have defaults; existing unique-IP/expiry indexes are retained. No dependency or environment change. Current configuration stays disabled unless an administrator explicitly enables it.

Before activation, verify all serving backends run this release, quarantine sync is fresh, proxy client-IP configuration is correct and provider permissions are suitable. Keep an independent administration path. Do not claim protection from a NORMAL score or cf-* headers alone.

For edge errors, keep the durable quarantine record. Restore token/network access and wait for reconciliation, or explicitly release after inspecting provider state. A provider timeout is not permission to delete ownership metadata. Do not downgrade to a release without intent/revision support while pending edge work exists.

## Validation

Behavioral units cover policy off, deadline/rotation, boundary threat samples, late responses, stale cache completion, expiry/IPv6, failed PATCH, body timeout, uncertain outcomes and external provider changes. A guarded disposable Mongo/Redis test starts two independent Node processes and a loopback Cloudflare transport fixture; it checks invalidation, reconnect/fallback, per-IP leases/CAS, unknown-rule adoption, retained cleanup failures and original-zone cleanup. The existing authenticated browser test covers vi/en ×light/dark ×320/390/1280 and API grants/CSRF/realtime/lifecycle, with explicit mode/provider-status checks.

Fixtures do not certify real Cloudflare enforcement. No production quarantine, load attack, campaign or test email is required. Exact final Fast CI, GitHub workflows and deployed runtime evidence belongs in the release PR.

VPS1 local acceptance (2026-11-04): Fast CI1310/1310PASS,0FAIL/0SKIP, including12 new behavioral tests; syntax/format/static/guides/hygiene PASS. Dedicated real-Mongo/Redis two-process transport acceptance PASS; Chromium12layouts plus scoped socket/API ACL/lifecycle PASS, mobile/desktop screenshots inspected. Local runner needed GNU coreutils/jq and vendor receipts rebuilt against the new lock hash; this is test-toolchain preparation, not a production source change. Exact-head GitHub/main/deployment/runtime evidence remains in the release PR.
