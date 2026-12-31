# Telegram Storefront · Core 1.181.0 / Bot Telegram 1.9.0

## Vai trò bot

Mỗi bot chỉ nên dùng cho một vai trò. Nâng cấp Core trước rồi cập nhật Bot Telegram chính thức từ thư viện addon. Nâng cấp không tự thay token hoặc webhook. Cảnh báo khi nhập chỉ so khớp mã băm ID bot trên trình duyệt. Hệ thống vẫn kiểm tra quyền khi lưu.

1. Vào **Telegram Bot → Vai trò bot** bằng tài khoản quản trị viên. Xem tên, ID đã che, nơi cấu hình và quyền sử dụng. Chọn **Kiểm tra webhook** để đọc trạng thái tại Telegram. Tắt đăng nhập không tự gỡ webhook hệ thống.
2. Nếu hai nơi lưu cùng token, chọn nơi muốn giữ. Chẳng hạn, chọn **Dùng cho hệ thống** để gỡ token trùng ở addon và giữ nguyên webhook hệ thống đang đúng. Dùng bot có ID khác cho Core và addon độc lập. Cửa hàng dùng chung Core không cần thêm bot độc lập.
3. Xem kỹ vai trò, webhook và cảnh báo. Xác thực lại trước khi xác nhận trong 90 giây. Không đổi khi có tin chờ, chứng chỉ riêng, webhook lạ, token cùng ID khác nhau hoặc vai trò đích đã có bot khác. Tắt đăng nhập trước khi chuyển bot hệ thống và kiểm tra nguồn cấu hình môi trường. Chỉ chuyển khỏi Core khi bot trống, đã dừng, hết phiên xác minh và không còn liên kết, giao dịch hoặc cấu hình cửa hàng.
4. Telegram được kiểm tra lại sau khi ghi. Bot Core mới là cửa hàng đang tắt. Gửi riêng lệnh xác minh trong 5 phút, hoặc kích hoạt lại để cấp mã mới. Kiểm tra quyền chủ bot và tin nhắn tự động khi dùng addon.
5. Chọn **Xem trước khôi phục** trong 30 ngày bằng tài khoản đã chuyển nếu cấu hình và webhook còn khớp. Bản sao mã hóa lưu cấu hình vai trò, không chứa lịch sử tin nhắn. Khôi phục có thể đưa xung đột cũ trở lại. Nếu kết quả ghi không rõ, hệ thống thử trả webhook cũ. Khi chưa xác minh được, dùng **Khôi phục thao tác gián đoạn** sau khi kiểm tra kết nối. Với tiến trình bị ngắt, chờ ít nhất 3 phút. Không ghi đè địa chỉ lạ.

## Bot roles

Upgrade Core before installing the official addon from the library. Upgrading keeps existing tokens and webhooks. In **Telegram Bot → Bot roles**, administrators can check the current webhook and preview which role to retain. Duplicate ID checks run locally while typing. Use a distinct bot for system login, Core and the standalone addon. An integrated Core storefront needs no extra standalone bot.

Reauthenticate and confirm within 90 seconds. Pending updates, unknown endpoints, custom certificates, inconsistent tokens, occupied destinations and active use block transfers. Disable login and check environment overrides before moving the system token. Only unused, paused Core bots without store data, links or transactions can move out. A new Core storefront stays inactive until verified privately within five minutes. Review owners and automatic replies before using the addon.

The service checks Telegram after writing and attempts compensation on failure. The initiating admin can preview restoring encrypted settings within 30 days if the configuration and webhook still match. Restoration can reintroduce an old conflict. Message history is outside the backup. Check connectivity and use **Recover interrupted transfer** for an uncertain result. Allow three minutes after an interrupted process. Unknown webhooks are never overwritten.

## Bot độc lập trùng cấu hình

Từ addon 1.8.1, nếu bot cũ trùng ID với bot đăng nhập hoặc bot Core, chỉ luồng gửi và nhận của bot độc lập đó bị chặn. Trang cài đặt vẫn mở được. Token, webhook và lịch sử được giữ nguyên khi phát hiện xung đột. Kiểm tra cảnh báo tại trường token và dùng một bot có ID khác. Đổi token cùng ID không giải quyết xung đột. Sao lưu trước khi chủ động thay bot vì lịch sử cục bộ gắn với bot trước.

## Bật cửa hàng

Trong Hệ thống nâng cao → API & kết nối → Telegram Bot, chọn **Tạo bot cửa hàng riêng** khi thêm bot mới. Thêm bot bằng token của BotFather trên trang quản trị, đăng ký webhook rồi gửi lệnh xác minh trong chat riêng. Không dùng bot OTP, bot độc lập hoặc bot đang nhận cập nhật ở nơi khác. Bản cũ mặc định giữ mục đích vận hành. Không có chuyển giao tự động.

**Core dùng độc lập.** Chọn bot → Cửa hàng & menu. Addon tùy chọn có cùng trình thiết kế tại Cửa hàng và menu → Bot do Core quản lý. Hai lối vào dùng chung API và quyền trên bot. Dữ liệu cửa hàng do Core giữ. Tắt addon chỉ đóng giao diện của addon và bot độc lập. Dùng **Tạm dừng** trong cửa hàng để ngừng nhận đơn. Nếu đã cài addon, cập nhật riêng trong thư viện addon sau khi Core mới chạy ổn định.

1. Trong Thiết kế, tạo màn hình, đặt nhãn VI/EN, chọn hành động và đích. Kéo hàng hoặc bấm mũi tên. Mỗi màn hình tối đa 10 hàng, 3 nút mỗi hàng. Kiểm tra đường đi từ home. URL chỉ nhận các trang công khai được phép trên cùng origin. Trong lời nhắn, dùng `{language}` để hiển thị ngôn ngữ và `{count}` để hiển thị số SKU đã chọn. Không điền khóa hay thông tin thanh toán.
2. Lưu nháp, xem thử, **Gửi thử** bản tóm tắt đến tài khoản riêng đã ghép của chủ bot. Gửi thử không tạo hóa đơn. Khi gặp lỗi phiên bản, sao chép nội dung cần giữ và tải lại trước khi sửa. Xuất bản cần lý do. Lần xuất bản đầu vẫn tạm dừng, phải bấm **Mở cửa hàng**. Mục Phiên bản giữ năm bản cũ gần nhất.
3. Khách dùng `/shop từ khóa` để tìm theo tên hoặc SKU và `/faq` để đọc câu trả lời đã duyệt tại chỗ. Khách nhắn `/start`, chọn phím nhanh hoặc nút inline. `/menu` làm mới, `/cancel` thoát nhập liệu, `/language` đổi ngôn ngữ, `/clear` thử xóa tin menu hiện tại. Ghép bằng Hồ sơ → Thông báo → Telegram, gửi `/link` kèm mã rồi xác nhận trên web. Ví chỉ đọc còn yêu cầu bật chủ đề Ví. Không gửi nội dung cấp hàng trong bot.
4. Cài đặt → Hỗ trợ để thiết lập người liên hệ và FAQ. Khách xác nhận trước khi tạo ticket. Nhân viên trả lời tại Trung tâm hỗ trợ. Ghi chú nội bộ không chuyển ra chat. Nếu dùng MCP, bật riêng chính sách AI và quyền ứng dụng của bot, duyệt tay trước. AI nhận tin riêng đủ điều kiện ngay từ tin đầu. Chuyển nhân viên hoặc gửi `/ai off` sẽ dừng phiên AI. Gửi `/ai on` để bật lại khi đã kết thúc hỗ trợ.
5. Chọn sản phẩm đang bật, đặt giá XTR nguyên cho dịch vụ nội bộ. Giá 0 chỉ tra cứu. Đặt điều khoản VI/EN và địa chỉ hỗ trợ cho `/paysupport`. Chỉ bật bán sau khi thử hóa đơn, cấp quyền và hoàn trong môi trường Telegram thử. Theo dõi các trạng thái paid_pending_fulfillment, review, refund_pending. Đối soát thủ công xem 100 giao dịch gần nhất. Trạng thái không rõ phải kiểm tra trực tiếp trước khi thao tác tiếp. Không dùng trình hoàn ví VND cho XTR.
6. Chiến dịch chỉ gửi tới liên kết đã đồng ý. Lên lịch theo giờ máy quản trị, có thể dừng phần đang chờ. Giờ yên lặng của bot theo UTC+7. `/stop` hủy đăng ký tin cửa hàng, theo dõi kho và phiên hỗ trợ Telegram. Lịch sử mua và ticket gốc vẫn còn.
7. Vận hành hiển thị mẫu sự kiện 7 ngày, 25 sự kiện gần nhất, lượt từng bước theo phiên bản, số liên kết còn hoạt động theo mã giới thiệu và tối đa 50 giao dịch ưu tiên các khoản cần kiểm tra, tổng XTR tách theo trạng thái. Không coi phản hồi API thành công là khách đã đọc.

## Quyền

Mỗi thao tác quản trị cần quyền trên bot của chính tài khoản đang đăng nhập. Đọc dùng `telegram.read`. Ghi cần `telegram.write`, xác thực quản trị gần đây và quyền chuyên biệt.

| Việc | Quyền bổ sung |
|---|---|
| Thêm bot | telegram.bots.manage, secrets.write |
| Lưu nháp, xuất bản, gửi thử | telegram.menus.edit, telegram.menus.publish, telegram.menus.test theo từng thao tác. Gửi thử cần telegram.groups.send |
| Mở, tạm dừng, tồn kho và chiến dịch | telegram.store.manage. Các chức năng liên quan cần commerce.read/write, webhooks.write, support.write, wallets.read, mcp.write hoặc telegram.groups.send |
| Tra soát và hoàn | telegram.payments.reconcile và commerce.read để xem, telegram.payments.refund và commerce.write để hoàn |
| Xem sự kiện | telegram.audit.read |

## Kết nối kho

Có thể quản lý thủ công bằng **Ghi tồn**. Số lượng giới hạn có hiệu lực cho cả web và bot. Để nhận dữ liệu bên ngoài, tạo endpoint Webhook dành riêng do cùng Admin sở hữu, chọn nhận thông báo, lưu ID trong cấu hình kho, xuất bản và ghi tồn ban đầu để gắn SKU. Dùng [giao thức webhook đã ký](WEBHOOKS.md) tại `POST /api/integrations/webhooks/<id>`. Schema dữ liệu ví dụ bên dưới cần thay mã bot, mã lần gửi, thời điểm và revision thực tế.

```json
{
  "id": "warehouse-update-01",
  "data": {
    "type": "telegram.stock.v1",
    "bot": "abcdefghijklmnopqrstuvwx",
    "sku": "SERVICE-01",
    "units": 12,
    "revision": 1,
    "asOf": 1798416000000
  }
}
```

`asOf` tính bằng mili giây Unix và không cũ quá 5 phút. Giá trị revision là phiên bản tồn đang hiển thị. Nếu xung đột, đọc lại số lượng sau giữ chỗ hoặc bán trước khi gửi bản mới. Không tái sử dụng bản cũ với revision mới. Hết 15 phút không nhận số liệu mới sẽ chặn thanh toán SKU kết nối. Để quay về thủ công, bỏ ID nguồn, xuất bản và ghi lại số tồn đã kiểm tra. Danh sách chờ không thu tiền.

## Kiểm thử, vận hành và quay lui

- Chạy `node --require ./test/helpers/env.js --test test/unit/telegram-store.test.js`. Dùng `node --require ./test/helpers/env.js test/telegram-store-smoke.js PORT` với replica set thử riêng trên loopback. Script tạo và xóa DB ngẫu nhiên có tiền tố tg_test_. Dùng `node test/telegram-store-browser.js` với Chromium và puppeteer-core trong môi trường thử.
- Dùng bot thử riêng, một tài khoản khách và một quản trị viên. Kiểm tra OTP, lệnh bot cũ, ghép và gỡ, quyền, mẫu, quay lui, dừng chiến dịch, ticket, mua và hoàn. Kiểm tra webhook cho message, my_chat_member, callback_query và pre_checkout_query. Theo dõi 24 giờ trước mở rộng. Kiểm thử mô phỏng không xác nhận dịch vụ thật.
- Sao lưu dữ liệu MongoDB, khóa mã hóa và volume addon như hệ thống hiện tại. Không thêm port hoặc biến bắt buộc. Chạy cùng phiên bản web và worker. Tạm dừng trước khi khôi phục menu. Không hạ về Core chỉ hiểu ví nếu có XTR hoặc tồn hữu hạn. Giữ bot và webhook hoạt động để xử lý biên nhận đến muộn và khiếu nại.

## English quick start

Addon 1.8.1 isolates legacy Login or Core identity conflicts. Standalone traffic is blocked while settings and Core stores remain available. Initialization does not change tokens, webhook registration or history. Back up before replacing the bot because local history is bot-specific. Use a different bot ID. Rotating the same bot token does not resolve the conflict.

In Advanced System → API & integrations → Telegram Bot, create a dedicated storefront bot, register and verify its webhook and select Store & menus. Core works alone. The optional Telegram Bot addon opens the same console under Core-managed bots. Independent, operations and OTP bots keep their connections. Use a new bot, never transfer an existing webhook during installation.

Use `{language}` and `{count}` for language and configured SKU count. Search with `/shop keyword` and use `/faq` for local approved help. Operations shows stage counts by release, active referral counts and up to 50 payments with exceptions first. Edit bilingual screens, drag rows or move them with arrows, choose allowed actions and preview. Save a draft, send a text-only test to your verified private target, publish with a reason and explicitly open the shop. Reload before resolving a concurrent edit. Restoring one of five previous versions creates a fresh release. Disable new orders with Pause. Disabling the addon does not disable a Core shop.

Customers link through Profile → Notifications → Telegram. The wallet topic allows balance lookup. Staff reply through Support Center. Keep MCP manual until the consent, revocation and handoff flows have been tested. Campaigns require opt-in. Use /stop to unsubscribe. Internal service purchases require explicit XTR pricing, terms and a payment support contact. Test in Telegram's test environment before selling. Only confirmed successful payments can grant access. Review uncertain payments before retrying. Refund Stars in the storefront, never through wallet credits.

Manual stock applies to web and bot purchases. For signed stock updates use a dedicated inbound notification endpoint, configure its ID and bind the SKU by saving initial stock. The sample uses Unix milliseconds, current stock revision and a unique event ID. Stale feeds stop sales after 15 minutes. Clear the source, publish and save verified stock to return to manual inventory. Keep the webhook and compatible worker running through recovery. Do not downgrade past the first XTR order or limited inventory.

[Telegram API](https://core.telegram.org/bots/api) · [Digital payments](https://core.telegram.org/bots/payments-stars) · [Telegram setup and MCP](TELEGRAM_BOT.md)
