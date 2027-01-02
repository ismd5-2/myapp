## Phạm vi bản dịch theo trang

- Admin tải khóa dùng chung trước. Mỗi lần mở module qua `loadScript("/api/admin/assets/js/…")`, trình duyệt tải gói khóa từ đúng đường dẫn asset, kèm tham số `scope` đã ký. Máy chủ kiểm tra tài khoản, quyền của asset và thiết bị. Luôn truyền đường dẫn đầy đủ cho bộ tải. Yêu cầu trùng dùng chung kết quả, kể cả khi đang tải.
- HTML trang và fragment AJAX chứa mã phạm vi. Trang đầy đủ tải từ điển qua tệp JavaScript cùng origin trước khi chạy frontend. Fragment tải JSON qua request riêng trước khi chạy script của trang mới.
- Từ điển gồm các khóa được tham chiếu bởi script của trang, các module phụ thuộc và giao diện chung được giữ lại khi điều hướng AJAX. SSR và API tiếp tục dịch ở máy chủ. Addon có thể dùng thêm bản dịch từ gói đã cài.
- Hai endpoint /api/system/translations.js và /api/system/translations kiểm chữ ký, thời hạn và tài khoản của phạm vi. Phạm vi Admin kiểm lại quyền Admin. Phạm vi addon kiểm phiên bản gói và quyền theo endpoint hoặc view đã cấp. Máy chủ tự chọn khóa cho từng phạm vi.
- Trình duyệt lưu các từ điển đã tải trong bộ nhớ của tài liệu. Khi quay lại cùng phạm vi với cùng ngôn ngữ và phiên bản bản dịch, frontend tái sử dụng từ điển. Làm mới từ trình Quản lý ngôn ngữ xóa bộ nhớ đệm. Response đến muộn không được ghi đè từ điển của trang mới.
- Service Worker dùng scope=push cố định, giới hạn ở hai khóa tiêu đề và nội dung mặc định của thông báo. Nội dung bản dịch công khai vẫn có thể đọc từ tài nguyên riêng của trang.
- Endpoint JavaScript tuần tự hóa dữ liệu với JSON.stringify rồi escape ký tự <, U+2028 và U+2029. Khi thêm cách ghép khóa động mới ngoài template prefix và [namespace,key].join, mở rộng bộ chọn trong services/frontendI18n.js và kiểm thử thiếu khóa.
- Kiểm thử gồm test/unit/page-i18n.test.js, test/unit/frontend-i18n.test.js và test/browser/page-i18n.browser.test.js với MongoDB replica set riêng tại PAGE_I18N_MONGO_URI.

# i18n cho JavaScript frontend

## Chọn ngôn ngữ ở chân trang

Nút hiển thị tên và cờ của ngôn ngữ đang dùng. Mở danh sách để xem các ngôn ngữ đang bật. Dấu tích đánh dấu lựa chọn hiện tại. Cờ dùng chung danh mục với trang quản trị. Mã có vùng như `en-GB` dùng cờ của vùng đó. Với mã như `en` hay `zh-Hans`, máy chủ suy ra vùng theo `Intl.Locale`. Khi thiếu ảnh cờ, nút dùng biểu tượng cờ Unicode hoặc quả địa cầu nếu không có quốc gia tương ứng.

## Chỉnh chữ trong Dashboard

1. Vào **Quản trị → Hệ thống → Cấu hình → Ngôn ngữ**, chọn ngôn ngữ rồi tìm theo nhóm chức năng, khóa hoặc nội dung. Cần quyền `languages.read` để xem và `languages.write` để sửa.
2. Chọn **Sửa** để mở một khóa hoặc bật **Chế độ sửa** để xem nội dung cả trang. **Thu gọn** giữ phần đang nhập. Người chỉ đọc dùng **Xem**. Giữ các biến như `{{name}}`, `{{count}}` và `{{appName}}`. Xóa nội dung để dùng lại bản mặc định hoặc bản dự phòng. Bộ lọc **Đã sửa** gom các câu đang sửa.
3. Chọn **Lưu nháp và xem trước**. Bản nháp được giữ riêng theo tài khoản và ngôn ngữ sau khi tải lại. Đối chiếu các câu trước và sau, rồi bấm **Xuất bản** và xác nhận. Khi hai người thay cùng một câu, chọn bản muốn giữ và lưu nháp lại. Các thay đổi trên khóa độc lập được giữ nguyên.
4. Mở lịch sử để xem người sửa, thời điểm và nội dung của 250 thay đổi gần nhất. Khôi phục đưa câu cũ vào bản nháp. Xem lại và xuất bản để áp dụng. Tải lại màn hình đang mở để dựng lại các nhãn đã hiển thị.
5. Ở mỗi dòng, dùng công tắc để bật hoặc tắt ngôn ngữ trên website. Khi tắt, khách không còn chọn được ngôn ngữ đó. Các yêu cầu tiếp theo dùng ngôn ngữ còn bật theo quy tắc lựa chọn bên dưới. Muốn tắt ngôn ngữ mặc định, chọn ngôn ngữ khác trong **Thiết lập website** trước. Luôn giữ ít nhất một ngôn ngữ đang bật.
6. Admin vẫn sửa, xuất bản, nhập và xuất tệp khi ngôn ngữ tắt. Các bản nháp, câu đã dịch, lịch sử, thuật ngữ và chế độ dịch được giữ nguyên. Tác vụ dịch cũ mất hiệu lực, kể cả khi bật lại ngay. Lệnh đã gửi đến nhà cung cấp có thể vẫn bị tính phí. Sau khi bật lại, chọn **Dịch phần còn thiếu** nếu cần tiếp tục ngay.
7. Trong **Dịch tự động**, chọn ngôn ngữ đích và **Chế độ dịch**. Khi thêm ngôn ngữ, chế độ được lưu cùng ngôn ngữ. Để thay đổi chế độ hiện tại, bấm **Áp dụng chế độ dịch**. **Dịch hàng loạt** dùng nhóm và ô tìm kiếm của trình sửa, ẩn khi chọn dịch thủ công hoặc tắt ngôn ngữ. Cấu hình dịch vụ dùng chung có nút **Lưu** riêng.
8. API `PUT /api/admin/languages/:code/enabled` nhận `enabled` kiểu boolean và `generation` từ schema quản trị. Các mục cũ mặc định đang bật. Tải lại khi nhận 409.

### Quản lý khóa và dịch tự động từ 1.213.0

- Trong **Thêm ngôn ngữ**, tìm quốc gia, ngôn ngữ hoặc mã rồi chọn dòng có cờ tương ứng. Chẳng hạn, Canada có cả `en-CA` và `fr-CA`. Kiểm tra tên hiển thị, mã và chế độ dịch trước khi lưu. Bạn vẫn có thể nhập thủ công. Các mã đã thêm được đánh dấu trong danh sách. Cờ theo vùng của mã. Với mã không ghi vùng, trình duyệt chọn vùng thông dụng.
- **Tạm dừng dịch** ngăn các lượt dịch mới của ngôn ngữ đó và giữ chế độ hiện tại. **Tiếp tục dịch** kiểm tra lại phần thiếu, gồm cả khóa thêm trong lúc dừng. **Tắt dịch tự động** chuyển sang dịch thủ công sau khi xác nhận. Các thao tác này giữ nguyên công tắc hiển thị, nội dung đã xuất bản và đề xuất. Để bật lại, chọn chế độ tự xuất bản hoặc chờ duyệt trong **Dịch tự động** rồi áp dụng. Nhà cung cấp vẫn có thể tính phí cho yêu cầu đã gửi.
- Chọn **Chờ duyệt** bên cạnh ngôn ngữ. Lọc theo nhóm hoặc tìm kiếm trước khi chọn. Đánh dấu từng khóa, dùng **Chọn cả trang** hoặc tiếp tục chọn ở trang sau. Thay đổi bộ lọc sẽ bỏ lựa chọn. **Duyệt đã chọn** dùng các khóa đã đánh dấu. **Duyệt tất cả kết quả** dùng mọi trang khớp bộ lọc. Cả hai lưu bản nháp riêng. Hãy xuất bản hoặc hủy nháp đang có trước. Xem trước rồi bấm **Xuất bản** và xác nhận. Nếu quay lại sau khi tải lại trang, chọn **Xem bản nháp**. Đối chiếu số khóa còn chờ và lịch sử sau khi xuất bản.
- Trong **Khóa tự tạo**, chọn **Xóa khóa** và xác nhận để xóa khóa, các bản dịch, đề xuất và lịch sử trên mọi ngôn ngữ. Xuất tệp cho từng ngôn ngữ trước khi xóa. Nếu cần khôi phục, tạo lại khóa và điền lại các câu từ bản sao. Không thể xóa khóa hệ thống hoặc khóa còn trong bản nháp. Nhờ người giữ nháp hoàn tất hoặc hủy nháp trước.

`GET /api/admin/languages/schema?compact=1&countries=1` trả thêm danh mục vùng, tên tệp cờ và mã ngôn ngữ. Trình sửa chỉ yêu cầu danh mục này khi mở. `PUT /api/admin/languages/:code/draft` nhận `review` thay cho `changes` khi duyệt hàng loạt. Gửi `draftId` rỗng, `revision`, `generation` và `review` chứa `keys` cùng `count`, hoặc `all: true`, `module`, `q` và `count`. Máy chủ lấy nội dung đề xuất từ kho, kiểm tra nguồn và kiểm tra lại khi xuất bản. `DELETE /api/admin/languages/keys/:key` nhận `version` từ `keyVersion` của dòng danh mục. Mã 409 yêu cầu kiểm tra lại thay đổi hoặc bản nháp đang giữ khóa.

### Chế độ dịch từ 1.154.0

| Chế độ | Câu còn thiếu và khóa mới |
| --- | --- |
| Dịch và tự động xuất bản | Dịch nền và xuất bản từng nhóm đã kiểm tra biến. Lịch sử ghi người thực hiện là `system`. |
| Dịch và chờ duyệt | Đưa câu dịch vào **Chờ duyệt**. Đây là mặc định cho ngôn ngữ cũ và mới. |
| Dịch thủ công | Chỉ dùng nội dung đã có, nội dung tự nhập hoặc nhập từ tệp. Không gọi dịch vụ dịch. |

- Khi thêm khóa trong Admin, nhập ít nhất một câu nguồn. Mỗi ngôn ngữ tự xuất bản được xếp lịch nếu ô của nó trống. Ô tạo đề xuất chỉ điều khiển các ngôn ngữ chờ duyệt. Sau cập nhật, lúc khởi động web, hệ thống rà các khóa thiếu trong danh mục lõi cho ngôn ngữ tự xuất bản. Các từ điển riêng của tiện ích nằm ngoài danh mục này.
- Khi chuyển sang tự xuất bản, các đề xuất đang chờ duyệt vẫn cần duyệt. Hệ thống giữ bản dịch đã nhập, khóa có nháp riêng và lựa chọn dùng lại câu mặc định. Đổi chế độ làm mất hiệu lực tác vụ cũ. Khi tạm dừng, các khóa mới sẽ được rà lại lúc tiếp tục.
- API tạo ngôn ngữ nhận `translationMode` với giá trị `auto`, `review` hoặc `manual`. Client cũ dùng `autoTranslate: false` khi tạo sẽ chọn thủ công. Để đổi, gửi `mode`, `generation` và `revision` hiện tại đến `PUT /api/admin/languages/:code/mode`. Khi nhận 409, tải lại thông tin trước khi thao tác tiếp.

### Nhiều khóa Lara Translate từ 1.155.0

1. Mở **Quản trị → Hệ thống → Cấu hình → Ngôn ngữ → Dịch tự động**. Chọn **Lara Translate** nếu chỉ muốn gửi nội dung cho Lara. Chế độ **Tự động** thử Google trước, rồi Lara và cuối cùng là MyMemory.
2. Điền Access Key ID và Access Key Secret. Bấm **Thêm cặp khóa** để nhập thêm hoặc chọn [tệp JSON mẫu](lara-keys.example.json) sau khi thay các giá trị mẫu. Có thể nhập tay và chọn tệp cùng lúc. Dùng mảng các cặp như bên dưới hoặc đối tượng có trường `laraKeys` chứa mảng.
3. Bấm **Lưu** rồi kiểm tra số khóa. Cặp cũ vẫn đứng đầu. Các ID mới được thêm theo thứ tự nhập tay rồi đến thứ tự trong tệp. Nhập lại ID đã lưu để đổi Secret tại vị trí cũ. Không giới hạn số cặp theo danh sách. Giới hạn dung lượng yêu cầu và tài liệu MongoDB vẫn áp dụng. ID trùng trong cùng lượt nhập hoặc thiếu một trong hai giá trị sẽ hủy toàn bộ lượt lưu.
4. Mở **Danh sách và hạn mức** rồi mở từng khóa để xem thông tin. **Bỏ dòng** xóa dòng chưa lưu. Để gỡ khóa đã lưu, chọn **Gỡ khóa** theo thứ tự và mã nhận diện, bấm **Lưu** rồi xác nhận. Muốn gỡ hết khi đang chọn riêng Lara, chuyển dịch vụ trước. Mã nhận diện là phần đầu của SHA-256 của ID. API quản trị không trả lại ID hay Secret.
5. **Xuất khóa Lara đã lưu** yêu cầu cả `languages.write` và `secrets.write` cùng xác minh thao tác nhạy cảm trong 5 phút gần nhất. Đặt và xác nhận mật khẩu riêng từ 12 đến 128 ký tự. Lưu mật khẩu tách khỏi tệp `lara-keys.json`. Nếu mất mật khẩu, cần xuất lại từ hệ thống còn giữ khóa. Tệp chỉ chứa các cặp khóa đã lưu theo thứ tự sử dụng. Hạn mức, bộ đếm và khóa đang nhập dở không đi theo tệp.
6. Để nhập lại, chọn tệp trong phần Lara, bấm **Lưu** rồi nhập mật khẩu tệp. Có thể nhập sang hệ thống khác. Tệp hỏng hoặc sai mật khẩu sẽ hủy toàn bộ lượt lưu. API `POST /api/admin/languages/translation/lara/export` nhận `password`, chỉ trả dữ liệu đã mã hóa và ghi số lượng vào nhật ký. Khi nhập, gửi `laraBackup` gồm `file` và `password` cùng cấu hình dịch.
7. Nếu tác vụ đã chờ hạn mức trước khi thêm khóa, bấm **Dịch phần còn thiếu** để thử ngay hoặc đợi đến mốc đã hẹn. Các tác vụ đang chạy sẽ dùng danh sách mới cho câu tiếp theo sau khi đồng bộ cấu hình.

```json
[
  { "id": "ACCESS_KEY_ID_1", "secret": "ACCESS_KEY_SECRET_1" },
  { "id": "ACCESS_KEY_ID_2", "secret": "ACCESS_KEY_SECRET_2" }
]
```

Khi Lara báo hết hạn mức, hệ thống thử lại chính câu đó với khóa tiếp theo. Lỗi 429 tạm bỏ qua ID trong 60 giây. Lỗi 402 và lỗi hạn mức sử dụng tạm bỏ qua ID trong 24 giờ. Hết tất cả khóa khi chọn riêng Lara thì tác vụ giữ kết quả đã dịch và chờ mốc thử lại gần nhất. Lỗi xác thực, lỗi mạng và lỗi biến trong câu dịch không làm đổi khóa. Kiểm tra khóa khi gặp lỗi xác thực.

[Lara tính hạn mức theo gói tài khoản](https://support.laratranslate.com/en/api-rate-limits). Các khóa cùng tài khoản có thể dùng chung hạn mức. Chỉ nhập khóa được phép sử dụng và kiểm tra giới hạn chi tiêu trên từng tài khoản. SDK dùng `noTrace`. Ứng dụng mã hóa khóa khi lưu. Giữ tệp JSON chứa khóa thật ở nơi riêng tư và không đưa vào Git.

API `PUT /api/admin/languages/translation/settings` nhận `provider`, `email`, `laraKeys` và `removeLaraKeys` (mảng mã đầy đủ từ `translation.laraKeyRefs`). Hai mảng trống giữ nguyên các khóa. Client cũ vẫn có thể thay cặp đầu qua `laraId` và `laraSecret`. `clearLaraKey: true` gỡ toàn bộ khóa Lara.

### Hạn mức từng khóa Lara từ 1.156.0

Mở **Quản trị → Hệ thống → Cấu hình → Ngôn ngữ → Dịch tự động** sau khi lưu khóa. Danh sách thu gọn mặc định và chỉ tải hạn mức khi mở. Số thứ tự và mã rút gọn giúp nhận diện từng khóa. Bảng tự cập nhật qua Socket.IO. **Cập nhật trạng thái** đọc lại dữ liệu của hệ thống mà không gửi yêu cầu dịch.

- **Đang dịch** xuất hiện khi có yêu cầu đang xử lý. **Ưu tiên khi dùng Lara** là khóa đầu tiên có thể thử. Các khóa còn lại ở trạng thái **Dự phòng**. Khi chọn tự động, Google vẫn được thử trước Lara.
- **Hết hạn mức** và **Tạm giới hạn tần suất** đi kèm giờ có thể thử lại theo đồng hồ của trình duyệt. Hệ thống chờ lần lượt 24 giờ và 60 giây theo quy tắc trên. Lara có thể cấp lại hạn mức vào thời điểm khác. Khi hết thời gian chờ do cạn hạn mức, hệ thống chờ lượt dịch thành công hoặc số dư mới do quản trị viên nhập để cập nhật ước tính.
- Số dư mặc định dựa trên [gói API miễn phí](https://developers.laratranslate.com/docs/pricing-page) với 10.000 ký tự/tháng, từ 00:00 UTC ngày 1. Ứng dụng trừ số ký tự nguồn thực gửi, kể cả mã thay thế cho biến, khi Lara trả kết quả thành công. Bản dịch dùng lại từ bộ đệm và yêu cầu thất bại không trừ thêm. Số dư ước tính bằng 0 không tự chặn dịch hay đổi khóa.
- SDK hiện tại không trả số dư. Lịch sử trước khi nâng cấp, dịch ở nơi khác và các khóa dùng chung tài khoản có thể làm số liệu chênh lệch. Kiểm tra [API Overview của Lara](https://support.laratranslate.com/en/how-to-track-api-usage-on-lara), mở **Chỉnh hạn mức và số dư** dưới khóa tương ứng, điền các ô cần đổi và bấm **Lưu**. Nhập số dư sẽ thay bộ đếm ước tính của khóa. Để trống ô này để giữ số đếm. Ngày bắt đầu được tính theo UTC, dùng ngày cuối tháng nếu tháng ngắn hơn. Điều chỉnh số dư không xóa thời gian chờ.

Quyền `languages.write` cho phép đọc `GET /api/admin/languages/translation/lara` và nhận sự kiện `admin:lara-usage`. API lưu cài đặt nhận thêm mảng tùy chọn `laraBudgets` gồm `ref`, `limit`, `resetDay` và `remaining` tùy chọn. Bộ đếm gắn với mã băm của ID, vẫn giữ khi đổi Secret hoặc gỡ rồi thêm lại cùng ID.

### Dịch hàng loạt và nhập xuất

- Chọn nhà cung cấp trước khi dịch. Nội dung nguồn sẽ được gửi tới dịch vụ đã cấu hình. Khi chọn **Tự động**, thứ tự là Google Cloud → Lara Translate → MyMemory. Dịch vụ thiếu khóa hoặc hết hạn mức sẽ được bỏ qua. Chọn đích danh một dịch vụ để giới hạn nơi nhận nội dung. Không nhập dữ liệu bí mật vào bản dịch. Một lượt gửi theo tìm kiếm và nhóm chức năng lấy tối đa 500 câu còn thiếu. Có thể tạm dừng và tiếp tục ngay trên dòng ngôn ngữ.
- Bộ đệm dùng bộ nhớ và Redis nếu đã bật, tối đa 7 ngày, phân biệt chế độ nhà cung cấp, cặp ngôn ngữ, câu nguồn và thuật ngữ. Không lưu kết quả lỗi. Khi tất cả dịch vụ hết hạn mức, tác vụ chờ mốc thử lại sớm nhất. Thời gian mặc định là 24 giờ khi không có thông tin khác. Bản dịch hoàn tất được giữ lại.
- Nhập thuật ngữ theo từng dòng `tiếng Việt = bản dịch`. Hệ thống giữ biến khi gửi dịch và dùng lại tối đa 1.000 câu nguồn đã có bản dịch được duyệt cho mỗi ngôn ngữ. Mở **Chờ duyệt**, chọn **Dùng đề xuất** rồi sửa, lưu nháp và xuất bản. Lọc **Nguồn đã thay đổi** để rà soát lại.
- Từ menu **Thao tác** của đúng ngôn ngữ, chọn **Xuất XLSX**, **Xuất JSON** hoặc **Xuất CSV** để tải bản đang dùng. Để nhập, chọn **Nhập Excel, JSON hoặc CSV**, chọn tệp, xác nhận số thay đổi rồi lưu nháp, xem trước và xuất bản. Giữ mã ngôn ngữ, khóa và phiên bản. Chỉ các câu thay đổi được đưa vào trình sửa sau khi nhập. Khi phiên bản đã đổi, xuất lại và đối chiếu. Tệp CSV đặt dấu nháy đơn trước tiền tố công thức.
- Các API tóm tắt và phân trang dùng `/api/admin/languages/schema?compact=1` và `/api/admin/languages/:code/catalog`. Lưu nháp bằng `PUT /:code/draft`, sau đó gửi đúng ID nháp tới `POST /:code/publish`. API PUT toàn bộ ngôn ngữ cũ cần `translationRevision` khi đã có phiên bản mới.

### Quy tắc ngôn ngữ

- Tên ngôn ngữ dùng mã hai hoặc ba chữ cái, có thể thêm hệ chữ và vùng, ví dụ `zh-Hant-TW`, `pt-BR`. Thứ tự lựa chọn là cookie, cấu hình website, tiêu đề Accept-Language theo trọng số, sau đó ngôn ngữ mặc định. Tra cứu lần lượt theo mã đầy đủ, mã cha, vi và en. Khóa tự thêm có thể dùng bản đầu tiên nếu vẫn còn thiếu.
- Dùng `req.t` và `App.t`. Khóa có biến đếm hỗ trợ các dạng `_one` và `_other` theo Intl.PluralRules. Định dạng bằng `App.i18n.date`, `App.i18n.number` và `App.i18n.currency`. Kiểm tra cả chiều RTL khi thêm ngôn ngữ viết từ phải sang trái.
- Chạy `node scripts/check-project.js` để đối chiếu khóa và biến thô giữa vi/en. Kiểm thử danh mục ở `test/unit/language-catalog.test.js`, kiểm thử Chromium dùng MongoDB riêng tại `test/browser/page-i18n.browser.test.js`.

## Quy ước viết JS

Dùng App.t("frontend.module.label", {name: value}) cho text. Không để câu Việt/Anh trong JS hoặc thêm helper chọn câu bằng biến vi. Thêm cùng một khóa/biến trong locales/vi.json và locales/en.json; schema quản lý ngôn ngữ tự nhận khóa đó.

Dùng textContent cho text và App.escapeHtml khi nội suy vào HTML. Dùng bản dịch từ tài nguyên theo phạm vi trang và giữ logic frontend trong tệp JavaScript. Preset HTML của Studio là nội dung layout, vẫn đi qua quy trình nháp/xem trước/xuất bản và sanitizer hiện có.

Không dịch mã API, tên trường, enum gửi server, CSS selector, đường dẫn, locale cho Intl, định dạng ngày, tên riêng nhà cung cấp, ví dụ token/header hoặc dữ liệu do người dùng nhập. Text server trả về tiếp tục qua i18n backend.

## Phạm vi rà soát

- Toàn bộ file JavaScript ứng dụng tại public/js/*.js (trừ bundle thư viện) và admin-assets/js/**/*.js; thêm public/sw.js. Những file không có text hiển thị vẫn được kiểm tra.
- Hơn 1.500 text trước đây bị ghi cứng đã được chuyển vào từ điển: quản trị, Core Platform, quản lý tiện ích, ngôn ngữ, layout, credentials, CI/update, SSH, DR operations, thông báo, tìm kiếm, health/SLO/tasks/trash/webhook.
- public/js/custom/, public/js/*.bundle.js, public/plugins/, public/default/ và public/js/vendor/ là bộ Metronic/thư viện hoặc bản tham khảo legacy. Không viết lại mã của nhà cung cấp để ghép vào dictionary ứng dụng; các màn hình ứng dụng dùng API/helper của core.
- JS trong các gói examples/addons/*/assets và _shared/assets là mã tiện ích độc lập, không nằm trong frontend lõi. Chúng có vòng đời cài/cập nhật riêng; thay source mẫu không tự đổi package đã cài. Việc chuyển text của từng tiện ích cần cập nhật package/i18n của tiện ích đó; bản 1.43.0 không tuyên bố đã chuyển toàn bộ các gói này.

## Triển khai và quay lui

**Ngôn ngữ website 1.164.0**

Nâng web và worker cùng phiên bản. Sao lưu `locales/runtime/managed.json`, `configs`, `larausages` và giữ kho khóa mã hóa hiện có. Không thêm biến môi trường. Ngôn ngữ cũ mặc định đang bật. Trạng thái tắt dừng tác vụ dịch còn chờ và giữ bản nháp. Tệp khóa Lara xuất từ Admin dùng mật khẩu riêng, chỉ chuyển các cặp khóa. Lưu mật khẩu riêng với tệp và giữ giới hạn dung lượng yêu cầu phù hợp khi nhập.

Trước khi quay về bản cũ, lưu tệp khóa và giảm danh sách về tối đa 50 cặp trên phiên bản mới nếu đang vượt ngưỡng. Bản cũ không đọc được danh sách lớn và có thể hiển thị lại ngôn ngữ đã tắt. Kiểm tra danh sách công khai, tạm dừng các tác vụ dịch liên quan trước khi quay lui.

**Hạn mức Lara từ 1.156.0**

Nâng web và worker cùng phiên bản. MongoDB tự tạo collection `larausages` chứa mã tham chiếu, số đếm, cấu hình ước tính và thời gian hoạt động của từng khóa. Sao lưu cùng `configs`. Không thêm biến môi trường hay tác vụ định kỳ. Khóa cũ bắt đầu với ước tính mặc định, cần đối chiếu số dư đầu kỳ đang dùng với Lara. Khi quay về 1.155.0, giữ collection này và hiệu chỉnh số dư sau khi nâng lại vì phiên bản cũ không ghi nhận lượt dịch.

**Bản dịch và tác vụ đang chờ**

Giữ bản sao có thể khôi phục của `locales/runtime/managed.json` cùng image và lockfile trước nâng cấp. Chạy web và worker cùng phiên bản Node 22 với phụ thuộc từ `npm ci`. Dùng volume cũ, không cần đổi biến môi trường hoặc chuyển dữ liệu. Kiểm tra đăng nhập vi/en, đổi ngôn ngữ, mở Admin và xác nhận bản nháp chưa công khai. Khi cần quay lui, tạm dừng dịch, giữ lại tệp hiện tại, dừng worker và cô lập các tác vụ dịch đang chờ trước khi quay về image cũ. Worker cũ có thể công bố trực tiếp kết quả. Chỉ khôi phục bản sao cũ khi cần, sau khi đối chiếu các bản đã xuất bản kể từ lúc sao lưu. Bản cũ chỉ hỗ trợ mã hai chữ cái và không hiển thị nháp hay lịch sử mới.

## Kiểm tra

frontend-i18n.test.js kiểm mọi khóa JS lõi tồn tại, biến vi/en có parity, không còn literal tiếng Việt trong JS ứng dụng, managed override tới browser, ngôn ngữ thứ ba, escape HTML và refresh không trùng request. Fast CI chạy guard khi frontend thay đổi.

Các test UI cũ đọc nội dung của đúng khóa đang được frontend tham chiếu thay vì yêu cầu câu tiếng Việt nằm trong JS. Test chức năng CI/SweetAlert/push giữ kiểm thao tác, lifecycle và đích điều hướng.

Full CI vẫn theo CI_POLICY.md; thay đổi text frontend không tự khởi chạy Full CI hay bắt đầu R4.
