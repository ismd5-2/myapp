# Admin Load Balancing — core 1.49.0

Hệ thống nâng cao → Load Balancing quản lý danh sách máy và theo dõi các app process đang kết nối cùng Mongo. Điều khiển LB-A sử dụng forced-command SSH hiện có; app không giữ Docker socket hay nhận shell command từ trình duyệt.

## Danh sách và theo dõi

Admin thêm/sửa/xóa tên, mã máy, IP mô tả, instance ID, slot A/B và ghi chú. Lưu dùng revision CAS; thay đổi đồng thời trả 409, không ghi đè. Thao tác sửa danh sách không cài VPS, đổi .env, SSH key, proxy, volume hoặc artifact.

Theo dõi tái sử dụng ClusterCapacityNode: heartbeat active/stale (150 giây), version/SHA, CPU/RSS của tiến trình và số Socket. Metrics không phải readiness. Máy đã đăng ký chưa có heartbeat hiển thị chưa có heartbeat; không suy ra máy đang tắt. Instance ID là ID tiến trình và thay đổi khi restart; cần cập nhật liên kết inventory khi muốn giữ tên tùy chỉnh. Nhiều VPS có thể gửi heartbeat qua shared Mongo, nhưng đây không chứng nhận LB-B hoặc storage xuyên host.

Controller hiển thị riêng slot/port/version/SHA, readiness, routing, excluded, môi trường, thời gian cập nhật, tác vụ và 20 kết quả gần nhất. Trạng thái định tuyến chỉ có hiệu lực khi status mới trong 10 giây, Nginx còn chạy và revision trên UNIX control socket khớp membership.

## Bật/tắt và điều khiển

- Bật: cần hai node đúng pinned SHA/core, addon ready và không excluded. HTTP phân tải, Socket.IO giữ affinity hiện có.
- Tắt: chọn A/B làm máy chính; cần máy này ready. Chỉ kết nối mới vào máy chính. Kết nối đã nhận trước reload có thể tiếp tục; không hứa cắt mọi socket ngay lập tức.
- Kiểm tra/đồng bộ: probe readiness và áp membership qua controller.
- Drain: loại node khỏi HTTP/socket upstream trước SIGUSR2, ngừng nhận việc mới. Từ chối nếu thiếu peer ready hoặc drain máy chính trong chế độ single.
- Khôi phục: recreate từ image bất biến đã ghim trong manifest rồi admission theo readiness. Production kiểm Fast CI của artifact trước recreate. Không phục hồi tiến trình đã drain bằng cách bật cờ tại chỗ.

Các thao tác host được xếp hàng, serialized bởi panel lock và controller lock, ghi queued/running/success/failed. API 202 chỉ là nhận yêu cầu; kiểm kết quả history và routing sau đó. Revision được kiểm lại dưới controller lock, tránh áp thao tác từ màn hình cũ. Lịch sử host giữ tối đa 100 job; giao diện xem 20. Giới hạn log panel.log và supervised watch theo runbook host; không coi controller chết là healthy.

## Host binding và cài đặt

Deploy đồng bộ scripts/load-balancer-agent.php, scripts/lb-a.php, update-agent.php và verify-release-ci.php vào /www/server/app-update. Forced-command key vẫn dùng updater hiện có, xác minh host fingerprint; chỉ thêm lb-status và lb-control với JSON base64url có whitelist action. Browser không gửi đường dẫn, project, image, secret hoặc shell.

Manifest cố định **/www/server/app-update/load-balancer.json**, root:root và mode 600. Tạo từ profile/manifest của docs/LB_A_ROLLING_DEPLOYMENT.md sau khi dựng và kiểm topology thực; stateDir/envFile phải thuộc root, app user không được ghi. Hai slot A/B nằm cùng host; địa chỉ remote trong inventory không đổi manifest hoặc tạo điều khiển multi-VPS.

Thêm tùy chọn manifest:

```json
{
  "enabled": false,
  "primary": "a"
}
```

Đây là hai trường bổ sung, không phải manifest đầy đủ. Profile cũ không có enabled mặc định balanced để giữ tương thích. Dùng supervised Nginx/watch và trỏ proxy HTTPS vào LB loopback sau khi gate topology thực đã đạt. Không nối controller staging vào domain production từ màn hình Admin. Khi manifest thiếu: available nhưng not configured, nút bật bị khóa và API từ chối 409. Website hiện tại vẫn tiếp tục topology đang chạy.

Không tự thay deploy production single-node bằng profile staging. Update pipeline hiện tại vẫn deploy một app; production hai node cần tích hợp deployment topology riêng trước rollout. Controller panel không tự mua máy, cấu hình shared storage hoặc tuyên bố HA.

## Quyền và realtime

loadbalancer.read xem inventory/telemetry/controller; loadbalancer.write sửa và điều khiển. Cần recent authentication 5 phút cho mutation, CSRF và rate limit cho host actions. Audit ghi configure/request/accepted; host history ghi kết quả thực. Không coi accepted là success.

Giao diện tải ban đầu qua HTTP, subscribe system:loadbalancer-watch trên App.socket, server cập nhật 10 giây khi có watcher. Không có frontend AJAX polling. Gỡ listener khi đổi tab/rời trang/logout; kiểm lại quyền và session expiry trước phát dữ liệu. Nội dung form đang sửa không bị snapshot ghi đè. Giao diện Metronic, dropdown action, SweetAlert xác nhận và toast; text quản lý tại locales/vi.json và en.json.

## Kiểm chứng

Test liên quan gồm validation/permission/freshness/command whitelist, Mongo CAS và recent-auth, socket logout, browser desktop/mobile vi/en/reader/XSS/cancel, và Nginx riêng để kiểm balanced → primary A/B → balanced cùng refusal khi primary/peer unready. Fixtures định tuyến không chứng nhận production multi-VPS. R8 staging full-app evidence cũ ở LB_A_ROLLING_DEPLOYMENT.md giữ đúng phạm vi artifact cũ. Release mới phải đối chiếu Fast CI, merged SHA, runtime health/readiness và smoke; Full CI chỉ chạy theo yêu cầu chủ repository.

### Evidence VPS ngày 2026-10-09

Mongo integration PASS (CAS hai request, delegated reader, recent-auth, host unavailable/revision refusal, 202 acknowledgement và socket logout). Chromium desktop/mobile vi/en PASS cho inventory lưu/xem lại, reader, textContent chống HTML injection, cancel không gọi API và không tràn màn hình. Nginx riêng ở loopback 13700 với hai readiness fixtures PASS balanced → primary A/B → balanced, từ chối primary/peer unready, stale revision, drain máy chính cuối và queued worker. Đây là controller/fixture evidence, không phải rollout production hai node hoặc multi-VPS.

Final VPS checks: deploy/static/format/release hygiene PASS; 544/544 unit tests, 0 skipped. Full CI không được yêu cầu và không chạy.
