# Docker D4 — Build image và Build & Update Compose service

Epic [#58](https://github.com/isbase64/myapp/issues/58), Issue [#62](https://github.com/isbase64/myapp/issues/62). Source review trên main `1b0cf8d` sau D3 PR #66 đã merge. D4 triển khai **nhánh và PR riêng**.

## Chức năng

- **Build image (build):** `docker compose build <service>`, KHÔNG recreate container đang chạy. Image ID trước/sau được lưu.
- **Build và cập nhật (update):** Build trước, sau đó `docker compose up -d --no-deps --no-build --force-recreate <service>` chỉ khi image đã build thành công; kiểm tra container healthcheck. Volume, port, network và mapping được giữ theo Compose. Nếu health fail, host cố gắng gắn lại **image cũ đã giữ lại** và recreate; chỉ ghi rollback `succeeded` nếu image đúng và healthy. Không rollback migration/database.
- **Triển khai phiên bản (release):** Tiếp tục dùng nút Updates/pipeline `deploy.sh` có CI/release gates. D4 **không tự git pull/fetch, không sửa checkout production** và không chạy Full CI.
- **Target:** Chỉ service Compose có `build.context` chính xác bằng thư mục project đã được host cho phép, có `image` tường minh khớp policy. Image-only Mongo/Redis không có build. Update yêu cầu Compose healthcheck, container/image baseline đang tồn tại. Đối với chính APP_DIR QuangIT, chế độ `update` bị chặn để bắt buộc qua `deploy.sh`; chế độ Build-only production cần opt-in `allowProductionBuild` và image/context hợp lệ.
- **Quyền:** `docker.deploy` + admin, preview → `App.confirm` → recent-auth → POST start. CSRF/rate limit từ router chung; hủy không khởi chạy. Frontend Metronic 8.2.1 và App.t vi/en, loadPage lifecycle, App.socket.
- **Job:** Mongo DockerBuildJob owner-scoped + liên kết SystemTask, host receipt/log JSON độc lập app. Host job được ghi trước khi tạo worker PHP nền; request ID duy nhất, không tự replay sau mất SSH/kết nối. `status` từ receipt và log qua HTTP, Socket.IO `system:docker-build` (server read ~5s khi có subscriber); tìm lại lịch sử/đối soát sau reconnect. Log host có ring buffer **128 KiB** (đọc stdout/stderr và vẫn để build chạy, báo `[D4 LOG TRUNCATED]` nếu bùng nổ); chỉ lấy 12KB cuối trên transport, redact/control-strip tại Node trước khi gửi UI, textContent. Không khẳng định có thể lọc mọi secret do ứng dụng/BuildKit đã ghi.
- **Preflight/lock:** host policy allowlist **mặc định không tồn tại = deny**; source Git SHA 40hex và tracked/untracked (không ignored) working tree sạch; xác thực image ID + container ID trong preview và **trước worker**, root Compose/context, disk >=1 GiB, inodes >=1k, MemAvailable >=350MiB. Worker duy nhất, cùng khóa `/tmp/quangit-deploy.lock`, timeout cho build và recreate; lỗi resource/lock không đụng service.

## D4 quản lý quyền Build trực tiếp trong Admin Dashboard (mới)

- Trong **Hệ thống nâng cao → Docker**, với dịch vụ Compose không quan trọng, dùng menu **Cho phép Build image** hoặc **Cho phép Build & cập nhật**. Host tự đọc project/service, `compose.yml`, `build.context`, `image`, healthcheck, source Git đã commit sạch. **Không cần tạo/sửa JSON thủ công**.
- Khi bấm cho phép, backend kiểm tra `docker.deploy`, admin, confirm + recentAuth + CSRF/rate limit, ghi audit trước khi gọi fixed host command. Host kiểm tra release SHA, lấy khóa deploy, và ghi nguyên tử `/www/backup/app-updates/docker-build/approvals.json` (0600, root-owned). Bản ghi gồm project/service, đường dẫn và image lấy từ host; browser không truyền đường dẫn/flags.
- Chỉ nhận source thuộc **`/opt/quangit-docker-builds/<project>/`** với `compose.yml`, Git commit sạch và **build context bằng chính source root**. **Bắt buộc host đã có mã nguồn này**: tự duyệt quyền không tạo/copy Git repo, không tự git pull, không tự trust Dockerfile tùy ý. Chỉ project owner đã audit và staging hợp lệ mới thêm vào thư mục này.
- Production `quangitpro`, service app/database/cache/proxy/agent/init không thể sử dụng cơ chế self-service. Để cập nhật app production, dùng Updates/Release CI pipeline. Dự án chưa có source dưới `/opt/quangit-docker-builds` sẽ nhận lỗi có hướng dẫn, **không cấp quyền/ngầm build**.
- Menu **Thu hồi quyền cập nhật** chỉ rút `allowUpdate`; **Thu hồi toàn bộ quyền Build** rút cả hai. Khi Git/Compose thay đổi, host vẫn chặn source dirty, image/context mismatch, SHA đổi trong lúc preview/worker; mỗi Build thật tiếp tục yêu cầu preview và confirm.
- Nếu chủ máy đã dùng `policy.json` thủ công, file đó **ưu tiên tuyệt đối**; thao tác phê duyệt trong Dashboard không được ghi đè. D4 không mở rộng nguồn sang `/www/wwwroot` hay Docker Compose production.

## Chính sách host thủ công (chế độ tương thích ưu tiên khi file tồn tại)

Host đọc `/www/backup/app-updates/docker-build/policy.json` do root quản lý, mode 0600, thư mục 0700. Chưa tạo file này trên VPS production. Source ngoài APP_DIR phải nằm dưới `/opt/quangit-docker-builds/<project>` (hoặc test override **chỉ trong fixture, không phải host production**).

Ví dụ chỉ dành cho Compose service test trong môi trường cô lập:

```json
{
  "targets": [{
    "project": "d4-sandbox",
    "service": "worker",
    "projectDir": "/opt/quangit-docker-builds/d4-sandbox",
    "imageRef": "quangit-d4-worker:smoke",
    "allowBuild": true,
    "allowUpdate": true
  }]
}
```

Yêu cầu `compose.yml` nằm trong `projectDir` và service có `build.context` đúng `projectDir`, `image` đúng `imageRef`. Mặc định **không có service nào được phép**. Không mở Docker socket vào ứng dụng và không nhận lệnh shell/flags từ trình duyệt. Admin cập nhật policy tại host ngoài Git và cần đánh giá bảo mật Dockerfile/compose (bao gồm BuildKit secrets, context, bind mounts), disk và HA trước khi cho phép.

## Xử lý lỗi Build policy

Nếu build policy chưa được cấu hình, API trả HTTP 409 có i18n. Service không nằm trong allowlist hoặc bị chặn cập nhật production trả HTTP 403. Giao diện hiển thị lý do mà không khởi chạy Build. Những lỗi host không xác định vẫn giữ cảnh báo 5xx. Không tự tạo policy hay mở quyền Docker trên production.

## Triển khai và rollback

**Source PR D4 không triển khai production.** Sau merge được phê duyệt, đồng bộ `scripts/update-agent.php` **và** `scripts/docker-build-agent.php` tới updater forced-command host `/www/server/app-update` cùng phiên bản, giữ lại các script D1–D3, SSH fingerprint và permissions. Worker gọi runtime updater độc lập: nếu thiếu file host, queue sẽ thành unknown chứ không tự chạy lại. Mọi policy phải được quản trị rõ ràng. D4 không yêu cầu env, port, volume production hay migration.

Chỉ triển khai web khi source/host script đúng SHA, health/readiness và permission đã xác thực, sau đó browser smoke vi/en desktop/mobile, dark/light, loadPage, pause/resume/reconnect, app self-recreate (sandbox), xem log + revoke. Rollback ứng dụng/host theo cùng release; image rollback cho một Compose service **không đồng nghĩa rollback dữ liệu**. Nếu policy vắng, API phải trả lỗi unavailable/deny an toàn.

## Bằng chứng test VPS1 sandbox 2026-10-15

Chỉ dùng Compose project `d4-sandbox`, base `redis:8-alpine` đã có sẵn, nguồn Git riêng dưới `/tmp/quangit-d4-acceptance-20261015/source`, không expose port, network `none`, volume `d4_data` riêng:

1. **Build-only PASS:** image ID thay đổi, container ID giữ nguyên.
2. **Build & Update PASS:** tạo container ID mới, health `healthy`, file trong volume `preserved-by-d4` còn nguyên.
3. **Build lỗi PASS:** cố ý thêm `RUN /bin/false`, kết quả `failed`; container đang chạy giữ nguyên.
4. **Update unhealthy & rollback PASS:** image có marker `/d4_unhealthy` khiến healthcheck fail; receipt `readiness_failed_rollback`, `rollback=succeeded`; Docker image ID khôi phục đúng, health healthy, volume còn nguyên.
5. Sandbox container, Compose volume, test policy/source và test image tag đã xóa. Không sửa app/Mongo/Redis/TTS production. BuildKit cache có thể còn chiếm dung lượng Docker; không prune cache của production ngoài phạm vi test.

Nghiệm thu **chưa hoàn tất**: Browser vi/en/mobile trên runtime D4, self-app worker/reconnect, simulate disk/lock conflict, full CI (không được yêu cầu), đồng bộ agent, deploy và health trên production. `SystemTask` chỉ là registry; host receipt mới là nguồn trạng thái cuối của job.

Trạng thái: CODE_IMPLEMENTED / SANDBOX_TESTED / PR_REVIEW / NOT DEPLOYED / DEVICE_PENDING. Link kiểm thử Fast CI và commit chính xác ghi trên PR/Issue #62.
