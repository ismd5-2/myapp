# API1 — Chuẩn hóa hợp đồng API và bảo mật (đợt 1)

## Phạm vi và giới hạn

- Base: `issha-1/myapp` nhánh `main`, commit gốc `69de0ee` (29/10/2026).
- Mọi thay đổi thực hiện trong nhánh API1 riêng, **không merge/deploy production tự động**.
- Đợt 1 chỉ chuẩn hóa `GET /api/core/v1/users` (query) và OpenAPI tương ứng, chưa đổi dạng JSON trả về, cookie/session, quyền, collection hoặc các URL khác.
- Không tự chuyển toàn bộ API sang `/v2`, không thêm gateway/container và không sửa giao dịch ví/đơn hàng.

## Hợp đồng đang tồn tại (giữ nguyên)

- Success: `{ status: true, code, message, data }`.
- Failure: `{ status: false, code, message, messageKey, data: null }`.
- API Key: `X-API-Key` / `X-Tool-Key`; quyền `scope` + grant; quota key MongoDB.
- OpenAPI: `GET /api/core/openapi.json`; các endpoint core có tiền tố `/api/core/v1`.
- Trạng thái HTTP dùng mã thực tế, không ép lỗi nghiệp vụ thành HTTP 200.
- Request qua cookie vẫn giữ CSRF; Bearer/API key không chuyển sang lưu localStorage.

## Thay đổi đợt 1

- `services/apiContract.js` chuẩn hóa tham số nguyên dương trong `page/limit`, có giới hạn `page <= 100000`, `limit <= 100`. Thiếu query dùng mặc định `page=1`, `limit=25`. Tham số không hợp lệ trả HTTP 400.
- `GET /api/core/v1/users` dùng helper này. Vẫn trả `{ page, limit, total, items }` trong `data`, projection người dùng như cũ, scope/grant như cũ.
- OpenAPI bổ sung `page/limit` cùng mã HTTP 400 cho users; test contract phải khớp.
- Giữ nguyên tất cả hành vi hợp lệ trong phạm vi mặc định và giới hạn được tài liệu hóa. Client truyền query sai định dạng hoặc vượt giới hạn cần xử lý lỗi 400 thay vì dựa vào fallback ngầm trước đây.

## Kiểm kê rủi ro cần xử lý ở API1 tiếp theo

1. **Rate limit:** `middleware/rateLimit.js` mặc định `RATE_LIMIT_STORE=memory`, trong khi API Key quota dùng MongoDB `store: "mongo"`. Trước khi bật nhiều instance phải kiểm tra cấu hình runtime và thử nhiều worker; không thay biến môi trường production dựa trên suy đoán.
2. **Versioning:** Core đã có `/v1`; Shop/Wallet/Admin chưa có hợp đồng phiên bản chung. Thiết kế policy nhưng không di chuyển route đang được client dùng.
3. **OpenAPI coverage:** Tài liệu core hiện mới một tập endpoint; mở rộng sau khi kiểm kê và kiểm thử quyền tương ứng.
4. **Response consistency:** `middleware/response.js` giữ envelope hiện hữu; kiểm thử lỗi 401/403/409/429/503 trước mọi thay đổi toàn cục.
5. **Phạm vi API ngoài core:** Webhook, Addon, Android hooks, admin/session và BFF cần phân loại theo credential, CSRF, rate limit, schema và đối tượng client.

## Đợt hoàn thiện API1

- Core OpenAPI includes standard response schemas and privileged grant annotations.
- Route scanner and security/versioning inventory are in API1_ROUTE_AUDIT.md.
- Global rate limit now supports an opt-in shared-store failure policy, default unchanged.
- New tests cover API key headers, HTTP 429/503, OpenAPI contract and route inventory.
- Actual shared Redis resilience and runtime dynamic Addon inventory require staging evidence before claiming full deployment acceptance.

## Kiểm thử và phát hành

- `node --check services/apiContract.js`
- `node --check routers/coreApi.js`
- `node --test test/unit/api1-core-contract.test.js`
- `npm run ci:fast` trên nhánh API1, cùng các test được chọn; không chạy Full CI.
- GitHub Fast CI đúng head PR phải PASS trước khi đề nghị merge.
- Nếu phát hành sau khi được chấp thuận: kiểm readiness/health, API Key scope, OpenAPI, mẫu query mặc định và `400` trên VPS2 trước, có phương án rollback theo SHA.
