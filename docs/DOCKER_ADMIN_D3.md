# Docker D3 — Start / Stop / Restart có kiểm soát

Epic #58 · Issue [#61](https://github.com/isbase64/myapp/issues/61) · Phụ thuộc D1/D2 đã merge (PR #64/#65).

## Phạm vi triển khai

- Quản trị viên có **docker.operate** (và chức năng xem danh sách qua docker.read) mới thấy menu Start/Stop/Restart. Không cấp quyền này tự động cho user khác. Middleware auth/admin + recent-auth trong vòng 5 phút, CSRF và rate-limit dùng hệ thống có sẵn.
- Người dùng chọn hành động → API tạo **preview** được ghi audit và lưu Mongo, gắn container ID 64 hex, host, tên, project, service, trạng thái hiện tại, tác động và source release SHA → App.confirm (Hủy không thực hiện) → recent-auth → POST execute confirmed=true. Bản preview hết hạn sau 5 phút.
- Mongo DockerOperation giữ owner/action/prepared/running/succeeded/failed/unknown, requestId _id 24hex, audit trước thao tác và kết quả, lịch sử 30 bản ghi gần nhất, lưu 30 ngày. Socket.IO chỉ phát invalidation đến tài khoản thao tác; lịch sử chi tiết đọc qua HTTP có xác thực. Khi mất phản hồi, UI thông báo unknown; chủ sở hữu nhấn Đối soát, không tự thực thi lại.
- Host forced-command chỉ cho phép docker-operation-preview ID ACTION; docker-operation-execute REQUEST_ID RELEASE_SHA ID ACTION; docker-operation-receipt REQUEST_ID. Action chỉ start/stop/restart, không nhận tên tùy ý, flags hoặc shell. Host tự kiểm ID thực 64hex/Compose project/service/label hiện tại, file policy cụ thể, release SHA, trạng thái thích hợp, khóa tác vụ + khóa deploy.
- Receipt được ghi **trước khi gọi Docker** trong directory host, độc lập web app. Nếu host mất tiến trình, receipt running trả unknown; cùng requestId không được chạy lại. Timeout/SSH mất kết nối chỉ là unknown, cần đối soát lại; không phát lệnh tự động. Restart chính app có thể gián đoạn kết nối, kết quả vẫn ở host.

## Đăng ký tự động không cần sửa JSON (mới)

- Mỗi lần **preview** Start/Stop/Restart, host dùng `docker inspect` để phát hiện **container Compose có project/service/name hợp lệ**, không phụ thuộc ID cũ. Các dịch vụ Compose thông thường tự được phép vào bước preview; việc thực thi vẫn cần quyền `docker.operate` của admin, xác nhận, recentAuth, audit, lock và kiểm tra lại ID/state/SHA.
- **Production project `quangitpro`, cơ sở dữ liệu, cache, proxy, gateway, storage và agent** được phát hiện nhưng **không tự cấp quyền**. Trong Admin → Docker → menu container chọn **Cho phép thao tác** một lần (sau xác thực gần đây). Approval trên host lưu `approvals.json`, gắn chính xác project/service/name; vẫn áp dụng sau khi container recreate, không tự thao tác Docker. Menu **Thu hồi quyền** để vô hiệu hóa.
- **Container one-shot/init/permissions và container không có Compose labels hợp lệ** không được tự cấp quyền. Không hỗ trợ `rm`, `prune`, xóa volume. Nếu host đã có `policy.json` thủ công thì policy đó **được ưu tiên** và tiếp tục phải khớp ID cụ thể.
- `/www/backup/app-updates/docker-operations/approvals.json` do host tạo nguyên tử, `0600`, không phải file cần quản trị viên chỉnh tay. Tự nhận diện **không** có nghĩa tự cho phép restart production. Không tác động chính sách Build/Update D4 (cần image/context/source rõ ràng).

## Host policy thủ công (chỉ dành cho chế độ tương thích; mặc định tự nhận diện Compose)

Trường hợp muốn quản lý allowlist bất biến thủ công, chủ VPS **có thể** tạo file JSON sau; nếu không có file này, chế độ tự nhận diện Compose ở trên có hiệu lực và vẫn chặn critical cho tới khi được phê duyệt trong Admin:

`/www/backup/app-updates/docker-operations/policy.json`

Ví dụ dành riêng cho **container test**, phải thay mọi giá trị bằng ID thực (64 hex), tên, project và service chính xác và chỉ định actions:

```json
{
  "targets": [
    {
      "containerId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "name": "d3-worker",
      "project": "d3-sandbox",
      "service": "worker",
      "actions": ["start", "stop", "restart"]
    }
  ]
}
```

Bảo vệ thư mục 0700/file 0600, owner root; **không thêm** project/name wildcard. Khi container recreate (ID đổi), quyền cũ không còn hiệu lực. Init/permissions one-shot bị chặn kể cả policy ghi tên. Với dịch vụ app/database/cache/production, policy phải khai báo `allowCritical: true` **cùng các trường chính xác** và giao diện hiển thị cảnh báo tác động trước thao tác. Đừng thêm phần này nếu chưa có phương án HA/backup/rollback được chủ VPS phê duyệt.

## Xử lý lỗi policy trên Admin Dashboard

Nếu host chưa có policy.json thì API preview trả HTTP 409 và thông báo vi/en thay vì HTTP 500. Container/action không nằm trong allowlist trả HTTP 403. Trạng thái container không phù hợp trả HTTP 409. Lỗi SSH bất thường vẫn giữ cảnh báo 5xx. Dashboard hiển thị thông báo ngay trong mục Docker và không thực thi thao tác nào. Không tự mở quyền cho container production hoặc tạo policy.

## Deploy và rollback

**D3 PR chỉ chứa source, KHÔNG tự đồng bộ host production**. Sau phê duyệt PR, đồng bộ phiên bản tương ứng của `scripts/update-agent.php` **và** `scripts/docker-operation.php` tới host updater đã cấu hình forced-command; giữ các file D1/D2, SSH fingerprint, các quyền file và lock deploy hiện tại. Chưa có policy thì mọi thao tác sẽ bị từ chối ở bước preview, tránh thay đổi Docker ngoài ý muốn. Không mount Docker socket, không thêm port, env hay volume production.

Nếu deploy app trước agent, các endpoint thao tác phải trả unavailable. Rollback web/host tương ứng bản phát hành; receipt vẫn để host độc lập cho phép đối soát về sau. Không chạy Full CI trừ khi chủ repository yêu cầu.

## Nghiệm thu, kết quả và giới hạn

- Node/PHP fixture với host fake: policy deny, full-ID, audit fail closed, owner, confirm/recent-auth, replay/receipt interrupted, kiểm khóa và state.
- **Real Docker acceptance trên VPS1 (chỉ container test cô lập):** Tạo `quangit-d3-acceptance-20261015` từ image Redis đã có, không network/ports/volume, RAM 64MiB/CPU 0.2, nhãn project `d3-sandbox` service `worker`, policy test và receipt trong /tmp riêng. Dùng **source D3 host worker thật** với wrapper cho phép đúng immutable ID test, kết quả Start → running PASS, Restart → running PASS, Stop → exited PASS; receipt đọc lại sau Start PASS. Container/temporary policy/receipts đã xóa; Docker production không bị thay đổi.
- Regression riêng restart TTS chưa được thử với thao tác trên production vì không được phép; lệnh và file TTS cũ không sửa. Browser vi/en desktop/mobile, self-app restart recovery và GitHub Fast CI exact-head phải kiểm trước khi đánh dấu nghiệm thu toàn bộ/DEPLOYED.
- Nghiệp vụ D4 build/rebuild và D5 multi-host chưa triển khai. Không tự cho phép thao tác phá hoại (rm/prune/volume cleanup).

Trạng thái ban đầu: IMPLEMENTED / TESTED_IN_ISOLATION / PR_REVIEW / NOT DEPLOYED / DEVICE_PENDING. Ghi commit/CI chính xác ở [Issue #61](https://github.com/isbase64/myapp/issues/61) và PR D3.
