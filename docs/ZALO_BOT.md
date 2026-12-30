# Zalo Bot và MCP trong QuangIT

## Trung tâm API

Mở **Trung tâm API** trên bot cần kiểm tra. Xem [12 phương thức, quyền, mẫu và lịch sử](CHANNEL_API.md#zalo-bot). Kiểm tra trước khi gỡ webhook hoặc lấy một bản cập nhật vì có thể ảnh hưởng đến nhận tin.

## Soạn và gửi từ Admin

Tại **Zalo Bot → Người nhận**, mở **Gửi từ Admin** ở đúng cuộc trò chuyện.

1. Nhập chữ, chọn một đoạn rồi bấm **B**, **I**, **U**, **S**, màu hoặc cỡ chữ. Nếu chưa chọn đoạn nào, kiểu áp dụng cho cả tin. **Tx** xóa định dạng. Kiểm tra bản xem trước ngay bên dưới.
2. Khi chọn ảnh, chú thích tự chuyển thành chữ thường. Nếu muốn giữ kiểu chữ, bật **Gửi ảnh trước, tin chữ riêng sau**. Bản nháp định dạng được khôi phục nếu chưa sửa chú thích. Có thể gửi ảnh riêng bằng cách để trống chú thích và tắt tùy chọn tách tin.
3. Xem lại ảnh, chữ và người nhận rồi bấm **Gửi từ Admin**. Một lần xác nhận áp dụng cho cả hai tin. Xem kết quả ở **Duyệt và nhật ký** khi có quyền đọc nhật ký.

Ví dụ HTML `<b color="red">Xin chào</b>` và `<b style="color: red">Xin chào</b>` đều tạo chữ đậm màu đỏ. QuangIT chuyển cú pháp này thành chữ và các vùng `text_styles` của [sendMessage](https://bot.zaloplatforms.com/docs/apis/sendMessage/). Thuộc tính `color` là cách nhập nhanh trong Admin. Có thể dùng các thẻ b, strong, i, em, u, s, del, strike, h1–h6, p, div, ul, ol và li. Dùng xuống dòng trực tiếp, đóng thẻ đúng thứ tự và viết `&amp;` cho dấu &. Bộ soạn giới hạn 2.000 đơn vị UTF-16 và 32 vùng định dạng. Markdown được xem trước gần đúng và gửi ở dạng gốc.

| Thuộc tính trong style | Giá trị được nhận |
| --- | --- |
| color | red, orange, yellow, green, black hoặc mã tương ứng #db342e, #f27806, #f7b503, #15a85f, #050a19 |
| font-size | 13px, 15px, 18px, 20px |
| font-weight | normal, bold, 400, 700 |
| font-style | normal, italic |
| text-decoration | none, underline, line-through hoặc kết hợp hai kiểu gạch |

Ảnh tĩnh JPEG, PNG và WebP tối đa 10 MB được nhận diện từ dữ liệu tệp. Trình duyệt thu nhỏ ảnh lớn, tách khung tĩnh của JPEG có phần dữ liệu nối thêm và hiển thị bản xem trước. Máy chủ giới hạn 24 triệu điểm ảnh đầu vào, xoay theo EXIF, giới hạn cạnh dài 2.560 px và mã hóa lại ảnh để bỏ siêu dữ liệu. Nếu ảnh lỗi, xem hướng dẫn ngay dưới biểu mẫu. Hệ thống vẫn chặn liên kết và thông tin nhạy cảm. Không đưa HTML người dùng trực tiếp vào trang.

[sendPhoto](https://bot.zaloplatforms.com/docs/apis/sendPhoto/) chỉ nhận chú thích thường. Khi tách, cả hai phần được kiểm tra trước khi xếp hàng. Hệ thống tính hai lượt và chỉ gửi chữ khi nhận mã xác nhận ảnh. Giới hạn theo phút có thể làm chậm bước thứ hai trong thời hạn năm phút của yêu cầu. Nếu Zalo đã nhận ảnh nhưng từ chối chữ, chỉ sửa và gửi lại phần chữ. Nếu kết quả chưa rõ, kiểm tra cuộc trò chuyện trước khi gửi lại. Khi triển khai hoặc quay lui, tránh để worker phiên bản cũ xử lý yêu cầu `photoThenText` chưa hoàn tất.

## Kết nối lần đầu

1. Chuẩn bị một bot thử tại [Zalo Bot Manager](https://bot.zaloplatforms.com/docs/create-bot/), một tài khoản đã đăng nhập QuangIT và nhóm đã đồng ý nhận tin. Chọn một máy chủ HTTPS chính duy nhất. Dùng bot khác nhau giữa các môi trường.
2. Mở **Admin Dashboard → Hệ thống nâng cao → API & kết nối → Zalo Bot**. Thêm hồ sơ và nhập khóa trong mục Cấu hình. Quản lý khóa cần cả `zalo.write`, `zalo.bots.manage` và `secrets.write`. Cất khóa mã hóa trong kho bí mật và sao lưu riêng với dữ liệu. Tránh dán khóa vào yêu cầu hỗ trợ hoặc câu lệnh AI.
3. Kiểm tra nguồn truy cập mạng trong **Proxy & VPN → Zalo Bot**. API gửi yêu cầu POST đến `bot-api.zaloplatforms.com` qua HTTPS. Không ghi đường dẫn API vào log proxy. Không chuyển hướng. Nginx và Cloudflare cần chuyển nguyên JSON và header `X-Bot-Api-Secret-Token` đến `POST /api/integrations/zalo/webhook/:botRef`. Không mở cổng phụ, không bỏ xác thực toàn bộ tuyến tích hợp.
4. Lần đầu, chọn **Đăng ký webhook**. Dịch vụ đọc địa chỉ hiện tại và xác minh danh tính bot. Nếu bot dùng hệ thống khác, dừng hệ thống cũ, lưu cấu hình cũ ở nơi riêng rồi xác nhận chuyển. Chỉ bật bot khi Zalo xác minh thành công. Chọn **Kiểm tra webhook** để kiểm tra lại địa chỉ đã đăng ký. Nếu Zalo chưa trả về địa chỉ, nút này chỉ hướng dẫn đăng ký.
5. Tại **Người nhận**, tạo bí danh và lệnh riêng, gửi `/link` trực tiếp cho bot. Lệnh chỉ dùng một lần trong 5 phút. Làm mới, yêu cầu gửi một mã thử rồi nhập mã tại QuangIT. Bước xác nhận hết hạn trong 10 phút. Tối đa 5 lần thử.
6. Kiểm tra `can_join_groups` do Zalo trả về. Nếu được phép, thêm bot vào nhóm, tạo lệnh ghép nhóm rồi gửi `/bind` bằng chính tài khoản Zalo đã liên kết. Xác nhận mã thử từ nhóm. Không đưa mã chat riêng vào nhóm. Không suy đoán vai trò quản trị nhóm từ sự kiện Zalo.
7. Gửi thử có chủ đích từ Admin. Đối chiếu nội dung và nhóm trước khi cấp MCP. Hủy liên kết riêng của chủ bot sẽ hủy nhóm ghép qua liên kết đó. Thay khóa yêu cầu ghép lại. Các quyền độc lập gồm `zalo.read`, `zalo.write`, `zalo.bots.manage`, `zalo.groups.manage`, `zalo.groups.send` và `zalo.audit.read`.

### Khi Zalo báo không tìm thấy webhook

Trong lần cài đầu, `getWebhookInfo` có thể trả HTTP 200 kèm `ok: false`, `error_code: 404` và `description: "Not Found"` mà không có dữ liệu webhook. Nếu chắc chắn bot chưa được dùng ở nơi khác, chọn **Đăng ký webhook**. Không cần đổi Proxy & VPN chỉ vì phản hồi này.

HTTP 404 khi gọi API, lỗi mạng hoặc phản hồi sai định dạng sẽ dừng đăng ký. Nếu đã lưu địa chỉ nhưng Zalo báo `webhook.http.404`, kiểm tra đường dẫn HTTPS nhận POST. Với `webhook.http.403`, kiểm tra quy tắc truy cập và việc chuyển tiếp khóa xác minh. Không đưa khóa vào nhật ký hoặc yêu cầu hỗ trợ.

## Kết nối ứng dụng AI

Từ 1.186.0, AI Agent có thể [nhận ảnh, tệp và tin thoại trực tiếp qua MCP](ZALO_MCP_DIALOGUE.md#nhận-trực-tiếp-qua-mcp). Máy chủ không quét virus hay tự phiên âm khi Agent đọc tệp đến. Mục **Tổng quan → Dịch vụ máy chủ tùy chọn** dành cho quét tệp gửi đi và phiên âm theo yêu cầu.

Từ 1.169.0, xem [quyền đọc, ACK, trả lời riêng, webhook, chế độ gửi và quay lui](ZALO_MCP_DIALOGUE.md). Phần dưới mô tả quy trình gửi nhóm mặc định.

Bật MCP cho bot đã hoạt động. Trong [MCP Server](MCP_SERVER.md), bật máy chủ và chế độ vận hành. Đăng ký một ứng dụng riêng cho từng client. Chọn **Zalo Bot và phản hồi AI**, URI chuyển hướng chính xác và 1 đến 20 nhóm của cùng bot. Giữ mặc định duyệt từng tin khi thử. Quyền mới cần cả `mcp.write`, `zalo.write` và `zalo.groups.send`. Gói đọc, NotifyVN và các kết nối cũ giữ quyền cũ.

Dùng client MCP hỗ trợ Streamable HTTP, public client đăng ký trước, OAuth authorization code và PKCE S256. Nhập URL HTTPS của QuangIT kết thúc bằng `/mcp`, Client ID, resource và tập scope do QuangIT cấp. Không nhập khóa Zalo vào client. Kiểm tra tên ứng dụng, nhóm, mẫu, hạn mức rồi xác nhận bằng thiết bị tin cậy. Access token tối đa 5 phút, quyền làm mới tối đa 8 giờ. Đổi cấu hình ảnh hưởng phạm vi yêu cầu đăng ký và đồng ý lại.

| Công cụ | Scope | Tham số |
| --- | --- | --- |
| `zalo_group_list` | `mcp.zalo.groups.read` | `{}` trả bí danh và mã nhóm đã cấp cho client |
| `zalo_group_preview` | `mcp.zalo.groups.preview` | `groupRef` và nội dung hoặc mẫu, không ghi yêu cầu gửi |
| `zalo_group_send` | `mcp.zalo.groups.send` | Như xem trước, thêm `eventId` cố định cho cùng một ý định |
| `zalo_delivery_status` | `mcp.zalo.delivery.read` | `requestId` của chính client |

Bắt đầu bằng `tools/list`, sau đó gọi `zalo_group_list`. Khi có bí danh trùng nhau, yêu cầu chủ tài khoản chọn đúng mã. Ví dụ tham số của `tools/call` sau khi thay mã minh họa bằng mã nhận từ danh sách.

```json
{
  "name": "zalo_group_send",
  "arguments": {
    "eventId": "bao-tri-001",
    "groupRef": "abcdefghijklmnopqrstuvwx",
    "text": "Hệ thống sẽ bảo trì lúc 22 giờ. Vui lòng lưu công việc trước giờ bảo trì."
  }
}
```

Theo mặc định, tin tự soạn cần được chủ đăng ký xác thực và duyệt trong **Zalo Bot → Duyệt và nhật ký** trước khi hết 5 phút. Kiểm tra nội dung gốc, ứng dụng và nhóm. Cấu hình mặc định chỉ nhận văn bản 1–2.000 ký tự. Không chấp nhận khóa, địa chỉ đích thô, URL, trường thừa hoặc nhiều đích. Bộ lọc là lớp hỗ trợ, chủ tài khoản vẫn cần rà soát tin. Khi mất phản hồi, giữ nguyên tham số và `eventId` (tối đa 80 ký tự ASCII chữ, số, dấu gạch hoặc dấu chấm). Tra trạng thái bằng mã yêu cầu.

Nếu chủ tài khoản đã bật tự động cho đúng nhóm, thay trường `text` bằng `"templateRef": "deploy_result_v1", "variables": {"runId": "12345"}`. Mẫu `ci_result_v1` dành cho CI. Máy chủ đọc bản ghi tác vụ đã kết thúc của kho đang chọn và xác minh lại quyền cùng kết quả trước khi gửi. Không lấy kết luận hoặc nội dung tự do từ AI. Cảnh báo nội bộ và mẫu dùng chung mã nhận diện nguồn để tránh trùng.

## Nguồn và quyền riêng tư

- Mục thông báo cá nhân trong hồ sơ cho phép chọn bảo mật, tài khoản, đơn hàng, ví, hệ thống và addon. Chỉ nhắc người nhận mở QuangIT. Giữ nguyên email và push bảo mật bắt buộc. Không chuyển nội dung hộp thư, OTP hay tin riêng vào nhóm.
- Cảnh báo nhóm cần đăng ký từng đích. Nguồn gồm kết quả tác vụ được đồng bộ, thay đổi trạng thái phòng thủ, sự cố và ngưỡng tài nguyên từ giám sát vận hành. Tải CPU là tải trung bình một phút chia số lõi khả dụng. Giờ yên lặng tính theo UTC+7. Dữ liệu cũ, mất quyền hoặc nguồn chưa bật có thể khiến cảnh báo không phát sinh.
- Chọn lịch đang hoạt động của [Trợ lý MCP](MCP_DESK.md) để chuyển số vấn đề khi lịch chạy hoặc khi tình trạng thay đổi. Dùng giờ và mẫu nguồn của lịch. Với addon native, khai báo `zalo:notify`, chọn đúng phiên bản cài đặt và gọi `services.zalo.report({eventId, count})` từ ngữ cảnh addon. Chỉ chấp nhận số lượng nguyên 0–1.000.000. Nâng cấp addon cần chọn lại. Gỡ hoặc tắt nguồn ngăn gửi tiếp.
- Bật từng lệnh đọc trong **Lệnh Bot**. Các lệnh `/status /vps /ci /tasks /deploy /backup /security /stats /errors /help` trả tóm tắt trong chat riêng theo quyền hiện tại. `/ask` nhận diện từ khóa cục bộ, không chuyển câu hỏi ra dịch vụ AI. Nhóm chỉ nhận mẫu đã đăng ký và tin được phép, không nhận lệnh vận hành qua hội thoại.
- Admin gửi được ảnh JPG, PNG, WebP đến 10 MiB, thoại AAC đến 16 MiB, các tài liệu, tệp nén, âm thanh và video được phép đến 50 MiB hoặc mã sticker. Ảnh được xử lý lại. Có thể thêm chú thích cho ảnh và tệp, hoặc dùng định dạng chữ với tin không kèm tệp. Chỉ gửi tệp được phép chia sẻ. Máy chủ quét các định dạng tài liệu mới và tệp lớn bằng clamd. Xem [quyền và giới hạn MCP](ZALO_MCP_DIALOGUE.md).
- **Tổng quan** hiển thị hồ sơ sau khi kiểm tra bot, cập nhật webhook, chẩn đoán, tình trạng quét tệp gửi đi và thống kê gửi 7 ngày khi có quyền kiểm toán. Trong **Cấu hình**, tạm dừng giữ webhook tại Zalo. Gỡ webhook yêu cầu quản lý khóa, xác nhận đúng bot và đúng địa chỉ đang dùng, vô hiệu hóa MCP và hủy tin chờ. Chỉ thử lấy một sự kiện khi đã dừng và không còn webhook. Thao tác có thể tiêu thụ tin và chỉ hiện loại sự kiện. Đăng ký lại webhook trước khi nối lại ứng dụng.

## Theo dõi và dừng

Ngân sách mặc định 3.000 lượt/tháng là giới hạn cục bộ, không phải cam kết của Zalo. Mặc định 3 lượt/đích/phút và 30 lượt/ứng dụng/ngày. Dự trù cả lần thử kết nối. Chủ bot nhận thông báo ở mốc 80%, 90%, 100%. Chỉ cảnh báo vận hành nội bộ mới có thể báo lỗi qua email đã xác minh, Web Push đã bật hoặc Telegram đã liên kết. Không chuyển tiếp tin do ứng dụng bên ngoài gửi.

Đối chiếu mã yêu cầu trong sổ gửi với tác vụ `zalo.send` của hàng đợi. `pending_approval`, `queued`, `sending` đều chưa xác nhận thành công. `accepted` nghĩa là Zalo trả mã tin hợp lệ, chưa chứng minh có người đọc. `declined`, `expired`, `cancelled` dừng trước khi gửi. `failed` có nguyên nhân đã xác định. Khi gặp `unknown`, kiểm tra trò chuyện trước khi chủ động tạo yêu cầu khác. Không tự gửi lại sau khi đã bắt đầu truyền mà mất phản hồi. Dữ liệu yêu cầu tạm được mã hóa và xóa khi kết thúc, biên nhận được giữ 30 ngày.

Mã 401 dừng bot, 410 hoặc 422 khóa đích, 423 cần kiểm tra nội dung, 426 cần chờ kiểm tra webhook và 429 dừng ngân sách tháng. Nếu gửi sai, dừng bot, thu hồi client, ngắt lịch và đối soát các lệnh đang truyền. Dừng khẩn cấp MCP khóa các ủy quyền MCP. Tin Zalo đã chấp nhận không thể thu hồi bằng cách hủy hàng đợi.

## Standalone, kiểm tra và quay lui

Core đăng ký worker khi khởi động. Bản cài mới không có hồ sơ và không gửi tin. Nâng cấp bảo toàn cấu hình. Khi phục hồi dữ liệu, chặn đường ra Zalo trên máy khôi phục trước khi khởi động. Tắt bot, xác minh máy giữ webhook, kiểm tra tên miền và khóa, đối soát hàng chờ, sau đó đăng ký lại có kiểm soát. Đổi tên miền cần nhập lại khóa. Khi quay lui, dừng bot, cô lập webhook nếu cần, giữ khóa giải mã và dữ liệu biên nhận, sau đó khôi phục bản phát hành trước.

Kiểm thử với MongoDB cô lập, máy chủ HTTP cục bộ và SDK `@modelcontextprotocol/client`. Dùng `test/unit/zalo.test.js`, `test/integration/zalo-mongo.test.js` và `test/browser/zalo.browser.test.js`. Thử riêng một nhóm có phép với nhà cung cấp thật trước khi mở rộng. Kiểm tra nhận một lần, từ chối, hết hạn, thu hồi, báo cáo tự động và theo dõi 24 giờ. Không suy ra khả năng tương thích của ứng dụng AI cụ thể từ kiểm thử SDK.

Tham khảo [tài liệu Zalo](https://bot.zaloplatforms.com/docs/), [gửi tin](https://bot.zaloplatforms.com/docs/apis/sendMessage/), [xác minh webhook](https://bot.zaloplatforms.com/docs/apis/setWebhook/) và [mã lỗi](https://bot.zaloplatforms.com/docs/error-code/).
