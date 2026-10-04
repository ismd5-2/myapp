# Cài đặt và chuyển QuangIT sang VPS mới

Đây là hướng dẫn cài **hệ thống lõi QuangIT** từ repository [ismd5/myapp](https://github.com/ismd5/myapp). Addon được cài riêng sau khi hệ thống hoạt động.

**Đối chiếu lần cuối:** 2026-10-04, core **1.18.0**. Cấu hình chuẩn: Node.js 22 trong Docker, MongoDB 8, Docker Compose v2 và Nginx/aaPanel phía trước ứng dụng.

> Nếu chuyển hệ thống đang chạy, đọc [phần chuyển VPS](#8-chuyển-hệ-thống-đang-chạy-sang-vps-mới) trước. Giữ dữ liệu và khóa cũ; không tạo tài khoản admin hoặc khóa mã hóa mới trên VPS đích.

- **Cài mới:** làm phần 1–6, sau đó kiểm tra phần 9.
- **Chuyển VPS:** làm phần 8; chuẩn bị Docker/Git/HTTPS theo phần 2, 3 và 6.1.
- **Cập nhật sau này:** dùng phần 7; phục hồi/rollback ở phần 10.

## 1. Cần chuẩn bị

| Hạng mục | Chuẩn bị |
| --- | --- |
| VPS | Khuyến nghị Ubuntu 24.04 LTS hoặc 22.04 LTS, x86_64 có AVX đáp ứng yêu cầu MongoDB 8, 2 vCPU, RAM 4 GB, SSD 30 GB trở lên. Đây là mức khởi điểm, tăng theo dữ liệu/lưu lượng; cần thêm dung lượng để giữ backup và build image. |
| Quyền máy chủ | SSH bằng root hoặc tài khoản sudo; biết cổng SSH thực tế. |
| Tên miền | Ví dụ `quangit.pro`, quyền chỉnh DNS và cấp chứng chỉ HTTPS. |
| GitHub | Quyền đọc repository riêng tư `ismd5/myapp` và thêm Deploy key. Quyền quản lý Actions secrets nếu bật triển khai tự động. |
| Email | SMTP và địa chỉ gửi nếu dùng xác minh email, quên mật khẩu hoặc mã phê duyệt đăng nhập. |
| Khi chuyển VPS | Backup MongoDB, các volume file, `.env` cũ, commit đang chạy và phương án quay lại VPS cũ. |

Các lệnh bên dưới chạy trong **Bash với quyền root**; dùng `sudo -i` nếu đăng nhập bằng tài khoản sudo. Thay tên miền/IP/email minh họa bằng thông tin thật.

Kiểm tra đồng bộ thời gian bằng `timedatectl status`; 2FA/TOTP và lịch cron cần đồng hồ máy chủ đúng.

Giữ đường dẫn ứng dụng **`/www/wwwroot/quangit.pro`**, kể cả khi dùng tên miền khác: `deploy.sh`, `scripts/update-agent.php` và workflow GitHub đang dùng đường dẫn này cố định. Nếu đổi đường dẫn, phải sửa đồng bộ ba nơi đó và tài liệu này.

Chỉ mở ra Internet cổng HTTP 80, HTTPS 443 và cổng SSH cần dùng. Nếu dùng aaPanel, giới hạn cổng quản trị theo IP của bạn. Compose đã giới hạn app ở `127.0.0.1:3000` và không công khai MongoDB; giữ nguyên cấu hình này.

## 2. Cài Docker trên Ubuntu

Nếu VPS đã có Docker Engine và plugin `docker compose`, kiểm tra phiên bản rồi bỏ qua bước cài. Nếu dùng aaPanel, dùng Docker có sẵn hoặc cài Engine bên dưới; không cài thêm Nginx hệ thống cạnh Nginx của aaPanel.

```bash
apt-get update
apt-get install -y ca-certificates curl git openssh-client openssl python3 nano util-linux

install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker version
docker compose version
```

Đây là quy trình cho **Ubuntu mới**. Nếu có gói Docker cũ/xung đột hoặc dùng hệ điều hành khác, theo [hướng dẫn Docker chính thức](https://docs.docker.com/engine/install/ubuntu/). Không cần cài Node.js, npm, MongoDB hoặc PM2 trực tiếp trên VPS.

## 3. Lấy mã nguồn từ GitHub

Repository riêng tư cần xác thực. Cách đề xuất: tạo **Deploy key chỉ đọc**, riêng cho VPS này.

```bash
install -d -m 0700 /root/.ssh
ssh-keygen -t ed25519 -C "quangit-vps-github" -f /root/.ssh/quangit_github -N ""
cat /root/.ssh/quangit_github.pub
```

Chạy bước tạo khóa một lần; nếu file đã tồn tại, kiểm tra và dùng khóa hiện có thay vì ghi đè. Thêm **khóa công khai** vừa in vào GitHub → repository → **Settings → Deploy keys → Add deploy key**, không chọn quyền ghi.

Mở `nano /root/.ssh/config`, thêm cấu hình SSH sau và giữ các cấu hình khác nếu đã có:

```sshconfig
Host github-quangit
    HostName github.com
    User git
    IdentityFile /root/.ssh/quangit_github
    IdentitiesOnly yes
```

```bash
chmod 600 /root/.ssh/config
ssh -T git@github-quangit
```

Lần đầu kết nối, đối chiếu fingerprint với [khóa SSH GitHub chính thức](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints). Thông báo “successfully authenticated, but GitHub does not provide shell access” là thành công; lệnh này có thể trả mã thoát 1.

```bash
install -d -m 0755 /www/wwwroot
git clone git@github-quangit:ismd5/myapp.git /www/wwwroot/quangit.pro
cd /www/wwwroot/quangit.pro
git switch main
git rev-parse HEAD
```

Chọn commit/tag của thay đổi đã qua CI. Git là nguồn mã chuẩn; không dùng ZIP cũ để thay cho mã hiện tại.

## 4. Tạo cấu hình cho cài mới

**Chỉ làm phần này khi cài mới.** Chuyển VPS thì dùng `.env` của máy cũ theo phần 8.

```bash
cd /www/wwwroot/quangit.pro
umask 077
cp .env.example .env
chmod 600 .env

python3 - <<'PY'
from pathlib import Path
import secrets

path = Path(".env")
content = path.read_text()
content = content.replace("replace-with-a-long-random-secret", secrets.token_hex(48))
content = content.replace("replace-with-64-hex-characters", secrets.token_hex(32))
content = content.replace(
    "UPDATE_SSH_KEY_PATH=/www/server/app-update/id_ed25519",
    "UPDATE_SSH_KEY_PATH=/www/server/app-update/disabled_key",
)
path.write_text(content)
path.chmod(0o600)
PY

nano .env
```

Các giá trị phải đúng:

| Biến | Giá trị/cách dùng |
| --- | --- |
| `MONGO_URI` | Giữ `mongodb://mongodb:27017/app` khi dùng MongoDB trong Compose. `mongodb` là tên service, không dùng `localhost` trong container app. |
| `APP_NAME` | Tên hệ thống, ví dụ `QuangIT`. |
| `APP_URL` | URL HTTPS chính xác sẽ truy cập, ví dụ `https://quangit.pro`; không thêm đường dẫn. Origin này dùng cho passkey và liên kết hệ thống. |
| `JWT_SECRET` | Khóa ngẫu nhiên riêng của hệ thống, tối thiểu 32 ký tự; đoạn Python đã sinh 48 byte dưới dạng hex. |
| `TOTP_ENCRYPTION_KEY` | Đúng 64 ký tự hex (32 byte); đoạn Python đã sinh. Lưu bản sao an toàn cùng backup. |
| `UPDATE_SSH_KEY_PATH` | Khi chưa bật cập nhật trong Admin, dùng `/www/server/app-update/disabled_key` theo bước dưới. |
| `UPDATE_SSH_FINGERPRINT` | Để trống khi chưa bật updater nội bộ. |

Các biến Telegram, TMProxy, Pusher để trống nếu chưa dùng. SMTP nên cấu hình trong **Admin → Website → SMTP**: Compose hiện không chuyển các biến `SMTP_*` từ `.env` vào app.

### File mount cho updater khi chưa bật

Compose luôn mount `UPDATE_SSH_KEY_PATH` vào container. Trên VPS mới, cần tạo **file thường** cho đường dẫn đó, tránh Docker tạo nhầm một thư mục.

```bash
install -d -m 0755 /www/server/app-update
install -m 0644 /dev/null /www/server/app-update/disabled_key
docker compose config --quiet
```

File này rỗng, không phải khóa SSH. Hệ thống lõi vẫn chạy; nút cập nhật trong Admin chỉ hoạt động sau khi cấu hình phần 7.2.

Không commit `.env` hay khóa riêng vào GitHub. Không đổi `TOTP_ENCRYPTION_KEY` tùy ý khi đã có dữ liệu: khóa này dùng cho 2FA và các bí mật được mã hóa bằng cơ chế chung của hệ thống.

## 5. Kiểm tra và khởi động ứng dụng

### 5.1. Chạy kiểm tra phát hành trên đầy đủ mã nguồn

CI của thay đổi phải thành công trước khi triển khai. Khi cài thủ công, chạy thêm `release:check` bằng Node.js 22 trong container tạm, không cần cài Node trên host:

```bash
cd /www/wwwroot/quangit.pro
docker run --rm \
  --mount "type=bind,src=$(pwd),dst=/workspace" \
  --workdir /workspace \
  --env NODE_ENV=test \
  --env MONGO_URI=mongodb://127.0.0.1:27017/quangit_release_check \
  --env JWT_SECRET="$(openssl rand -hex 48)" \
  --env TOTP_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  --env APP_NAME="QuangIT release check" \
  --env APP_URL=http://localhost:3000 \
  node:22 sh -ec 'npm ci --ignore-scripts && npm run release:check'
```

Khóa trong lệnh này chỉ dùng cho kiểm tra, không thay khóa production. `release:check` gồm static/format/unit/E2E và kiểm tra phát hành. CI còn chạy integration với MongoDB riêng và kiểm thử passkey bằng Chromium; không chạy các bộ đó trên database production.

Image production loại `test/` và `docs/` theo `.dockerignore`, vì vậy không dùng `docker compose exec app npm run release:check` thay cho kiểm tra trên source đầy đủ. Dừng triển khai nếu kiểm tra thất bại.

### 5.2. Build và chạy

```bash
docker compose build --pull
docker compose up -d
docker compose ps -a
docker compose logs --tail=100 app mongodb
curl -fsS http://127.0.0.1:3000/api/system/health
curl -fsS http://127.0.0.1:3000/api/system/ready
```

Chờ MongoDB và app báo `healthy`; kiểm tra lại sau vài giây nếu app chưa sẵn sàng. Service `addon-permissions` chạy một lần để tạo thư mục/sửa quyền ghi volume; trạng thái `Exited (0)` của service này là bình thường và không cài addon nào.

Hai endpoint phải trả HTTP 200. Trước khi có admin, trang chính chuyển tới `/setup` là bình thường. Cài mới dùng `docker compose up`; `deploy.sh` có thể thoát “Already up to date” khi commit chưa đổi, nên không dùng nó thay bước khởi động đầu tiên.

## 6. Cấu hình tên miền, HTTPS và admin đầu tiên

### 6.1. DNS và Nginx

- Trỏ bản ghi A tới IP VPS; chỉ giữ AAAA nếu IPv6 cũng trỏ đúng VPS.
- Reverse proxy tới `http://127.0.0.1:3000`, giữ Host, forwarded headers và WebSocket upgrade cho Socket.IO.
- Cấu hình hiện tại tin đúng một lớp reverse proxy (Nginx); nếu thêm CDN/proxy khác, phải đối chiếu lại chuỗi proxy/IP client.
- **Giới hạn truy cập theo IP của bạn cho tới khi tạo xong admin đầu tiên**, vì `/setup` trên database rỗng cho phép tạo chủ hệ thống.

**Nếu dùng aaPanel:** tạo website cho tên miền, cấp SSL và bật chuyển HTTP sang HTTPS. Thêm reverse proxy theo [mẫu Nginx](deploy/nginx.quangit.conf.example) vào vhost aaPanel. Thêm `client_max_body_size 20m;` ở cấp `server` nếu cần tải nội dung ảnh; thêm tạm `allow IP_CUA_BAN; deny all;` trong location proxy. Kiểm tra và reload Nginx bằng aaPanel.

**Nếu dùng Nginx độc lập trên Ubuntu:** bỏ qua phần này khi đã dùng Nginx aaPanel.

```bash
apt-get install -y nginx certbot python3-certbot-nginx
nano /etc/nginx/sites-available/quangit
```

Mẫu HTTP ban đầu; thay tên miền và `203.0.113.20` bằng IP công khai của máy bạn đang dùng để truy cập:

```nginx
server {
    listen 80;
    server_name quangit.pro;
    client_max_body_size 20m;

    location / {
        allow 203.0.113.20;
        deny all;
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }
}
```

```bash
ln -s /etc/nginx/sites-available/quangit /etc/nginx/sites-enabled/quangit
nginx -t
systemctl reload nginx
certbot --nginx -d quangit.pro --redirect
certbot renew --dry-run
```

Nhập email nhận thông báo chứng chỉ khi Certbot hỏi. Kiểm tra cơ chế gia hạn SSL của aaPanel/Certbot. Cổng 80 phải nhận được challenge cấp SSL khi dùng HTTP-01.

### 6.2. Khởi tạo tài khoản và cấu hình lõi

1. Mở `https://quangit.pro/setup` từ IP được phép.
2. Nhập họ tên, username từ 3 ký tự, email và mật khẩu từ **12 ký tự**; điền mô tả/từ khóa nếu cần.
3. Hoàn tất cài đặt và đăng nhập admin. Không có tài khoản/mật khẩu admin mặc định.
4. Trong **Admin → Website**, kiểm tra tên website, cấu hình SMTP, gửi email thử. Chỉ bật bắt buộc xác minh email sau khi SMTP hoạt động.
5. Bật 2FA trong Hồ sơ → Bảo mật, lưu mã khôi phục. Thêm passkey theo [hướng dẫn passkey](docs/PASSKEYS.md).
6. Tạo thử backup trong Admin và kiểm tra bản backup có thể khôi phục.
7. Xóa hai dòng `allow`/`deny all` tạm khỏi location proxy, kiểm tra và reload Nginx để mở truy cập.

Passkey cần HTTPS và `APP_URL` đúng origin (scheme/host/port). HTTPS qua Nginx vào app HTTP nội bộ là cấu hình bình thường. Không đăng nhập production trực tiếp bằng IP hoặc HTTP.

## 7. Cập nhật hệ thống sau khi cài

### 7.1. GitHub Actions triển khai tự động

Workflow [Deploy Production](.github/workflows/deploy.yml) chạy khi có push vào `main`. Chỉ hợp nhất thay đổi sau khi CI trên commit mới nhất của PR thành công.

Trong GitHub → repository → **Settings → Secrets and variables → Actions**, cấu hình:

| Secret | Nội dung |
| --- | --- |
| `SERVER_HOST` | IP/hostname SSH của VPS đang phục vụ production. |
| `SERVER_USER` | Tài khoản SSH có quyền chạy Git và Docker tại đường dẫn ứng dụng; quy trình này dùng root. |
| `SERVER_SSH_KEY` | Nội dung khóa riêng dùng cho kết nối **GitHub Actions → VPS**. Khóa công khai tương ứng phải có trong `authorized_keys` của tài khoản trên VPS. |
| `SERVER_PORT` | Cổng SSH thực tế, ví dụ `22`. |

Dùng khóa riêng dành cho triển khai, khác khóa **VPS → GitHub** ở phần 3 và khóa updater nội bộ ở phần 7.2. Tạo khóa bằng `ssh-keygen` ở vị trí quản trị an toàn, thêm khóa công khai vào VPS, nhập khóa riêng trực tiếp vào Actions secret; không lưu trong source/`.env`. Khóa triển khai cần chạy được script shell, Git và Docker nên không dùng khóa forced-command của updater.

VPS phải đọc được repository bằng khóa phần 3. Runner GitHub phải kết nối được cổng SSH; điều chỉnh firewall/allowlist nếu cần. Workflow không thực hiện các bước cài Docker, khởi tạo `.env`, khôi phục dữ liệu hoặc cấp SSL.

Khi chuyển VPS, chỉ đổi `SERVER_HOST`/user/port/key sang máy mới sau khi máy mới đã được kiểm tra. Tránh hợp nhất code trong lúc đang sao lưu/chuyển máy để workflow không khởi động lại app cũ.

### 7.2. Bật cập nhật/rollback ngay trong Admin (tùy chọn)

Bỏ qua nếu chỉ cập nhật qua GitHub Actions hoặc SSH. Tính năng lõi này cần PHP CLI trên **host**, SSH từ container tới host và một khóa riêng bị giới hạn lệnh.

Các bước dưới dành cho VPS mới chưa có updater:

```bash
apt-get install -y php-cli openssh-server
systemctl enable --now ssh
install -d -m 0755 /www/server/app-update
install -d -m 0700 /www/backup/app-updates
install -m 0600 scripts/update-agent.php /www/server/app-update/update-agent.php
install -m 0700 deploy.sh /www/server/app-update/deploy.sh

ssh-keygen -t ed25519 -C "quangit-internal-updater" \
  -f /www/server/app-update/id_ed25519 -N ""

install -d -m 0700 /root/.ssh
touch /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
printf 'restrict,command="/usr/bin/php /www/server/app-update/update-agent.php" ' \
  >> /root/.ssh/authorized_keys
cat /www/server/app-update/id_ed25519.pub >> /root/.ssh/authorized_keys

# Container app chạy bằng user node, UID/GID 1000 trong image hiện tại.
chown 1000:1000 /www/server/app-update/id_ed25519
chmod 0400 /www/server/app-update/id_ed25519

ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

Không tạo lại/ghi đè khóa nếu đã có updater. Nếu PHP ở đường dẫn khác `/usr/bin/php`, sửa đường dẫn forced-command cho đúng.

Sửa `.env`:

```dotenv
UPDATE_SSH_HOST=host.docker.internal
UPDATE_SSH_PORT=22
UPDATE_SSH_USER=root
UPDATE_SSH_KEY_PATH=/www/server/app-update/id_ed25519
UPDATE_SSH_FINGERPRINT=SHA256:THAY_BANG_FINGERPRINT_HOST_MOI
```

`UPDATE_SSH_FINGERPRINT` là trường `SHA256:...` của **khóa host SSH** ở lệnh trên, không phải fingerprint của khóa client updater. Điều chỉnh cổng SSH nếu khác 22. Host phải cho phép tài khoản này đăng nhập bằng public key và Docker bridge phải truy cập được SSH; chỉ mở cho subnet Docker cần dùng nếu firewall đang chặn.

```bash
docker compose config --quiet
docker compose up -d app
```

Mở **Admin → Hệ thống → Cập nhật** và thử **Kiểm tra cập nhật**. Agent chỉ nhận `check`, `status`, `history`, `deploy` và `rollback <commit SHA>`; giữ nguyên hạn chế forced-command. Không mount Docker socket hoặc khóa SSH quản trị chung vào app.

### 7.3. Cập nhật thủ công qua SSH

1. Tạo backup v2 và tải một bản ra ngoài VPS; sao lưu file/volume liên quan nếu thay đổi cần chúng.
2. Bật bảo trì tại **Admin → Website → Cơ bản**; ghi lại commit đang chạy.
3. Xác nhận thay đổi mục tiêu đã qua CI đầy đủ. Nếu kiểm tra thủ công, dùng checkout/worktree riêng và lệnh phần 5.1; không chạy integration trên DB production.
4. Chạy script triển khai hiện tại từ `origin/main`:

```bash
cd /www/wwwroot/quangit.pro
git status --short
git rev-parse HEAD
git fetch origin main

(
  set -e
  QUANGIT_DEPLOY_SCRIPT="$(mktemp /tmp/quangit-deploy.XXXXXX)"
  trap 'rm -f "$QUANGIT_DEPLOY_SCRIPT"' EXIT
  git show origin/main:deploy.sh > "$QUANGIT_DEPLOY_SCRIPT"
  bash "$QUANGIT_DEPLOY_SCRIPT"
)
```

Script reset source về `origin/main`, build image, chạy `npm run check` trong image, chờ MongoDB, khởi động app rồi kiểm tra health/readiness. Đây là kiểm tra tại host triển khai, **không thay thế CI và `release:check` trên source đầy đủ**. Lưu thay đổi source đang làm dở trước khi chạy vì script dùng `git reset --hard`.

Sau triển khai, kiểm tra phần 9 rồi tắt bảo trì. `.env`, volume và cấu hình Nginx không tự được cập nhật bằng Git; áp dụng thay đổi cấu hình theo hướng dẫn của release.

Nếu bật updater nội bộ và cập nhật qua SSH/GitHub, đồng bộ hai script runtime sau khi triển khai thành công:

```bash
install -m 0600 scripts/update-agent.php /www/server/app-update/update-agent.php
install -m 0700 deploy.sh /www/server/app-update/deploy.sh
```

## 8. Chuyển hệ thống đang chạy sang VPS mới

### 8.1. Những dữ liệu phải giữ

| Volume/cấu hình | Nội dung | Cách chuyển bên dưới |
| --- | --- | --- |
| `mongodb_data` → `/data/db` | Tài khoản, cấu hình, quyền, 2FA, passkey, phiên và dữ liệu nghiệp vụ. | `mongodump`/`mongorestore` gồm dữ liệu và index; không copy thô DB đang chạy. |
| `backups_data` → `/app/backups` | Lịch sử backup v2. | Gộp trong `files.tar.gz`. |
| `avatars_data` → `/app/public/uploads/avatars` | Avatar. | Gộp trong `files.tar.gz`. |
| `site_uploads_data` → `/app/public/uploads/site` | Ảnh/logo/file website. | Gộp trong `files.tar.gz`. |
| `custom_code_data` → `/app/public/custom` | CSS/JS tùy chỉnh. | Gộp trong `files.tar.gz`. |
| `addons_data` → `/app/addon-data` | Gói addon đã cài, staging/backup và file addon nếu có. | Gộp trong `files.tar.gz`; không bắt buộc cài thêm addon. |
| `.env` | Khóa, URL và cấu hình runtime. | Copy riêng qua SSH; giữ quyền 600. |
| Nginx/SSL/SSH | Vhost, chứng chỉ/gia hạn, quyền đọc GitHub, quyền triển khai. | Cấu hình lại trên host mới; không nằm trong volume ứng dụng. |

Tên volume thật có tiền tố của Compose project. Các lệnh dùng mount của service, không đoán tên volume để copy.

**Giữ nguyên `TOTP_ENCRYPTION_KEY`** để đọc 2FA và dữ liệu mã hóa. Giữ `JWT_SECRET` nếu muốn giữ khả năng xác thực cookie cũ; đổi khóa này sẽ làm cookie cũ mất hiệu lực. Passkey giữ được khi chuyển DB và giữ nguyên hostname/origin. Nếu đổi hostname, người dùng dùng mật khẩu rồi đăng ký passkey mới.

Backup tải trong Admin gồm MongoDB EJSON và `source.tar.gz`, nhưng thao tác **Khôi phục** trong Admin chỉ phục hồi collection MongoDB, không tự giải nén source hay khôi phục volume file. Vì vậy cần chuyển cả file bên dưới; `.env` cũng không có trong backup Admin.

### 8.2. Chuẩn bị và sao lưu trên VPS cũ

1. Cài Docker/lấy source trên máy mới theo phần 2–3; chuẩn bị Nginx/SSL. Chưa chạy app hay tạo admin mới.
2. Hạ TTL DNS trước lịch chuyển. Ngừng cập nhật/deploy trong thời gian chuyển.
3. Bật bảo trì, tạo/kiểm tra backup v2 trong Admin và giữ một bản ngoài VPS.
4. Dừng app cũ để dừng request, cron và tác vụ nền; để MongoDB chạy cho `mongodump`. Đảm bảo không có app/worker khác đang ghi cùng DB.

Các lệnh giả định DB tên **`app`** như `.env.example`. Nếu đang dùng DB ngoài hoặc tên khác, điều chỉnh URI/tên namespace theo hệ thống thật trước khi chạy. Các khối sao lưu/khôi phục dùng `set -euo pipefail` để dừng khi một lệnh lỗi; xử lý lỗi trước khi tiếp tục.

```bash
set -euo pipefail
cd /www/wwwroot/quangit.pro
umask 077
QUANGIT_BACKUP_DIR="/root/quangit-migration-$(date -u +%Y%m%d-%H%M%S)"
install -d -m 0700 "$QUANGIT_BACKUP_DIR"
git rev-parse HEAD > "$QUANGIT_BACKUP_DIR/source-commit.txt"
cp .env "$QUANGIT_BACKUP_DIR/.env"
chmod 600 "$QUANGIT_BACKUP_DIR/.env"

docker compose stop app
docker compose exec -T mongodb mongodump \
  --db app --archive --gzip > "$QUANGIT_BACKUP_DIR/mongodb.archive.gz"

docker compose run --rm -T --no-deps --user 0 --entrypoint tar app \
  -czf - -C /app backups public/uploads/avatars public/uploads/site \
  public/custom addon-data > "$QUANGIT_BACKUP_DIR/files.tar.gz"

(
  cd "$QUANGIT_BACKUP_DIR"
  sha256sum .env source-commit.txt mongodb.archive.gz files.tar.gz > SHA256SUMS
  sha256sum -c SHA256SUMS
)
```

Chỉ tiếp tục nếu tất cả lệnh sao lưu thành công; không dùng archive rỗng/dở dang. Thư mục này chứa dữ liệu và `.env` thật, không đưa vào GitHub.

Chuyển thư mục qua SSH, thay địa chỉ VPS mới:

```bash
QUANGIT_NEW_VPS="root@203.0.113.10"
scp -r "$QUANGIT_BACKUP_DIR" "$QUANGIT_NEW_VPS:/root/"
```

Dùng `scp -P CONG_SSH` nếu cổng khác 22. Để app cũ dừng trong suốt quá trình chuyển; chạy đồng thời hai bản app trên hai DB riêng có thể tạo dữ liệu lệch và tác vụ trùng.

Nếu máy cũ không có quyền SSH trực tiếp sang máy mới, dùng máy quản trị làm trung gian để tải rồi chuyển cả thư mục; giữ file ẩn `.env` và kiểm tra checksum sau khi nhận.

### 8.3. Khôi phục trên VPS mới

Đổi đường dẫn bên dưới thành thư mục vừa nhận. **Chỉ khôi phục vào VPS/DB đích dành cho lần chuyển này**; `mongorestore --drop` thay thế các collection tương ứng tại đích.

```bash
set -euo pipefail
cd /www/wwwroot/quangit.pro
QUANGIT_BACKUP_DIR="/root/quangit-migration-YYYYMMDD-HHMMSS"
(
  cd "$QUANGIT_BACKUP_DIR"
  sha256sum -c SHA256SUMS
)

git fetch origin main --tags
QUANGIT_SOURCE_COMMIT="$(cat "$QUANGIT_BACKUP_DIR/source-commit.txt")"
git checkout --detach "$QUANGIT_SOURCE_COMMIT"
install -m 0600 "$QUANGIT_BACKUP_DIR/.env" .env
nano .env
```

Khôi phục cùng commit đã chạy trên máy cũ trước, nâng cấp code sau khi chuyển thành công. Nếu repo chưa có commit đó, fetch đầy đủ lịch sử rồi kiểm tra lại; không tự đổi sang commit mới hơn để chữa lỗi checkout.

Trong `.env`:

- Giữ khóa JWT/TOTP và các cấu hình ứng dụng cũ.
- Kiểm tra `MONGO_URI`, `APP_URL`. Cùng tên miền thì giữ URL cũ.
- Tạm đặt `UPDATE_SSH_KEY_PATH=/www/server/app-update/disabled_key` và để trống `UPDATE_SSH_FINGERPRINT`; cấu hình updater với khóa/fingerprint host mới theo phần 7.2 sau khi chuyển.

```bash
install -d -m 0755 /www/server/app-update
install -m 0644 /dev/null /www/server/app-update/disabled_key
docker compose config --quiet

# Kiểm tra source đầy đủ theo phần 5.1 trước khi build.
docker compose build --pull
docker compose up -d --wait --wait-timeout 120 mongodb
docker compose ps mongodb
docker compose exec -T mongodb mongosh --quiet --eval 'db.adminCommand({ping:1}).ok'
```

Chờ MongoDB `healthy` và lệnh ping trả `1` rồi khôi phục. Luồng này dùng MongoDB 8 ở cả hai đầu; nếu đang nâng cấp MongoDB từ phiên bản khác, theo quy trình tương thích của MongoDB riêng, không gộp với chuyển VPS.

```bash
docker compose exec -T mongodb mongorestore \
  --archive --gzip --drop --nsInclude='app.*' \
  < "$QUANGIT_BACKUP_DIR/mongodb.archive.gz"

docker compose run --rm -T --no-deps --user 0 --entrypoint tar app \
  -xzf - -C /app < "$QUANGIT_BACKUP_DIR/files.tar.gz"

# Sửa quyền ghi file bằng service có sẵn rồi mới chạy app.
docker compose run --rm --no-deps addon-permissions
docker compose up -d app
docker compose ps -a
curl -fsS http://127.0.0.1:3000/api/system/ready
```

Không cần vào `/setup`: tài khoản admin cũ nằm trong MongoDB vừa khôi phục. Nếu lại thấy wizard cài mới, kiểm tra DB/namespace/`MONGO_URI`, không tạo admin mới để bỏ qua lỗi khôi phục.

### 8.4. Kiểm tra trước khi đổi DNS và chuyển phục vụ

- Chuẩn bị SSL hợp lệ trên máy mới. Khi DNS còn trỏ máy cũ, có thể cấp bằng DNS-01 hoặc chuyển chứng chỉ hiện có qua kênh an toàn rồi cấu hình gia hạn; HTTP-01 cần DNS/challenge trỏ đúng nơi cấp.
- Dùng bản ghi hosts trên máy kiểm tra để tên miền thật trỏ IP mới. Với curl có thể kiểm tra riêng mà giữ hostname và xác minh TLS:

```bash
curl --resolve quangit.pro:443:203.0.113.10 \
  -fsS https://quangit.pro/api/system/health
curl --resolve quangit.pro:443:203.0.113.10 \
  -fsS https://quangit.pro/api/system/ready
```

- Khi bảo trì đang bật, admin đăng nhập bằng `https://quangit.pro/login?admin=1`. Kiểm tra mật khẩu/2FA/passkey, SMTP, ảnh, custom CSS/JS và dữ liệu theo phần 9.
- Đổi DNS A/AAAA sang VPS mới; xác nhận HTTPS và ứng dụng qua tên miền công khai.
- Đổi Actions secrets sang VPS mới, cấu hình updater nếu cần; cập nhật webhook/allowlist IP của các dịch vụ ngoài đang sử dụng.
- Tắt bảo trì trên VPS mới khi kiểm tra xong. Giữ VPS cũ dừng và backup cho tới khi chắc chắn hệ thống ổn định.

Nếu chuyển thất bại **trước khi máy mới nhận dữ liệu mới**, có thể trỏ DNS lại và chạy `docker compose up -d app` trên máy cũ. Nếu máy mới đã nhận ghi mới, phải sao lưu/đối chiếu và chuyển dữ liệu đó trước; quay lại DB cũ ngay sẽ mất phần phát sinh.

## 9. Kiểm tra sau cài đặt hoặc chuyển VPS

- [ ] `docker compose ps -a`: app/MongoDB healthy; `addon-permissions` kết thúc mã 0.
- [ ] `/api/system/health` và `/api/system/ready` trả HTTP 200 cả localhost và HTTPS công khai.
- [ ] HTTPS hợp lệ, HTTP chuyển HTTPS, cơ chế gia hạn chứng chỉ hoạt động.
- [ ] Đăng nhập admin bằng mật khẩu; 2FA/mã khôi phục và passkey hoạt động nếu đã bật.
- [ ] `/setup` không còn cho tạo admin sau khi cài/khôi phục.
- [ ] Admin → Website → SMTP gửi được thư thử; luồng quên mật khẩu/phê duyệt email dùng được.
- [ ] Avatar, logo, file, CSS/JS tùy chỉnh và dữ liệu MongoDB còn đủ sau chuyển.
- [ ] Socket.IO hoạt động: thay đổi/nhận thông báo cập nhật trực tiếp, không lỗi proxy/WebSocket.
- [ ] Cron/tác vụ nền chạy trên một VPS phục vụ; kiểm tra lịch sử chạy trong Admin.
- [ ] Tạo và kiểm tra một backup v2 mới; lưu thêm bản sao ngoài VPS.
- [ ] Nếu đã bật: GitHub Actions trỏ đúng VPS; Admin kiểm tra cập nhật kết nối được host.
- [ ] Tắt bảo trì sau khi hoàn tất các kiểm tra.

## 10. Backup, phục hồi và rollback

**Vận hành thường ngày:** tạo backup trong Admin, kiểm tra định dạng v2 có thể khôi phục, tải bản sao ra ngoài VPS. `BACKUP_RETENTION_COUNT` mặc định giữ 14 bản, là **số bản**, không phải số ngày. Backup cùng VPS không thay thế bản sao ngoài máy. Giữ `.env` và volume file cùng mốc dữ liệu khi cần phục hồi toàn hệ thống.

**Khôi phục DB trong Admin:**

1. Bật bảo trì.
2. Kiểm tra backup và trạng thái có thể khôi phục; bản v2 dùng `mongodb-ejson`, bản mới có checksum SHA-256.
3. Nhập đúng `RESTORE <backup-id>` khi xác nhận.
4. Hệ thống kiểm tra backup trước khi ghi DB và tạo checkpoint trước phục hồi; nếu lỗi, hệ thống cố phục hồi checkpoint.
5. Bảo trì vẫn bật sau phục hồi; kiểm tra app rồi tắt thủ công. Backup JSON cũ trước v2 chỉ dùng xem/đối chiếu, không dùng khôi phục phá hủy.

Thao tác này không phục hồi file/source/`.env`. Để khôi phục đầy đủ hoặc chuyển máy, dùng phần 8.

**Rollback code:** dùng commit đã qua kiểm tra/được ghi nhận trước cập nhật. `deploy.sh --target <40-character-commit-SHA>` chỉ nhận commit thuộc lịch sử `origin/main`. Script triển khai sẽ thử quay code/app lại khi khởi động hoặc kiểm tra health thất bại; không tự quay DB hoặc volume về thời điểm trước.

Khi rollback qua Admin, updater tạo backup dữ liệu trước khi chạy. Kiểm tra tương thích DB với phiên bản code đích; nếu DB đã thay đổi không tương thích, phục hồi backup tương ứng. Không giả định rollback code cũng rollback dữ liệu.

**Giữ nguyên volume.** `docker compose down` giữ named volumes; `docker compose down -v` xóa chúng. Không dùng `down -v`, `docker volume prune` hay `docker system prune --volumes` để xử lý lỗi cài đặt/cập nhật.

## 11. Lỗi thường gặp

| Hiện tượng | Kiểm tra/xử lý |
| --- | --- |
| App không khởi động | Xem `docker compose logs --tail=100 app`; kiểm tra đủ biến bắt buộc, JWT không còn placeholder, TOTP đúng 64 ký tự hex. |
| Không kết nối MongoDB | Dùng `MONGO_URI=mongodb://mongodb:27017/app` trong Compose; xem trạng thái/log MongoDB. |
| Lỗi mount updater, đường dẫn thành thư mục | Kiểm tra `UPDATE_SSH_KEY_PATH` trỏ file thường đã có; chưa bật updater thì dùng file rỗng phần 4. Không ghi đè khóa thật. |
| 502 từ Nginx | Kiểm tra app healthy và `curl http://127.0.0.1:3000/api/system/ready`; xem upstream trong vhost. |
| Tải ảnh/request bị 413 | Đối chiếu `client_max_body_size` của Nginx và `JSON_BODY_LIMIT`/`FOOD_MENU_BODY_LIMIT`/`FORM_BODY_LIMIT` của app; không chỉ tăng một lớp. |
| Passkey báo origin/RP ID sai | Dùng đúng HTTPS và hostname/port trong `APP_URL`; đổi hostname thì đăng ký passkey mới bằng tài khoản cũ. |
| Không nhận thư | Cấu hình SMTP trong Admin, kiểm tra tài khoản/cổng/TLS và kết nối outbound của VPS; các biến SMTP trong `.env` không tự đi qua Compose. |
| Admin không vào khi bảo trì | Dùng `/login?admin=1` và tài khoản admin cũ; vẫn cần 2FA/phê duyệt nếu tài khoản bật. |
| Updater không sẵn sàng | Kiểm tra file khóa đọc được bởi UID 1000, host fingerprint mới, SSH host/cổng/firewall, PHP CLI, forced-command và Git trên host. |
| Thiếu file sau khi chuyển | Đã chuyển đủ năm volume file cùng DB chưa? Khôi phục DB trong Admin không tự khôi phục file. |
| Hết dung lượng build/backup | Kiểm tra `df -h`, `df -i`, `docker system df`; giữ backup ngoài máy, dọn cache/image không dùng, không xóa volume dữ liệu. |

## 12. Giữ hướng dẫn luôn đúng với mã nguồn

Khi thay đổi yêu cầu cài đặt, cập nhật **file này trong cùng PR/commit**, đồng thời cập nhật ngày/phiên bản đã đối chiếu và `CHANGELOG.md` nếu ảnh hưởng vận hành. Quy tắc này được lưu trong [AGENTS.md](AGENTS.md), áp dụng cho những lần làm việc tiếp theo trong repository.

Các nguồn phải đối chiếu:

- [docker-compose.yml](docker-compose.yml): service, port, volume, biến môi trường, healthcheck.
- [Dockerfile](Dockerfile), [package.json](package.json), [package-lock.json](package-lock.json): runtime, dependency và lệnh kiểm tra.
- [.env.example](.env.example), [kiểm tra env](services/env.js): cấu hình bắt buộc và định dạng khóa.
- [setup](services/setup.js), [backup/restore](services/backup.js), [passkey](docs/PASSKEYS.md): khởi tạo, dữ liệu và yêu cầu xác thực.
- [deploy.sh](deploy.sh), [update-agent.php](scripts/update-agent.php), [workflow triển khai](.github/workflows/deploy.yml), [CI](.github/workflows/ci.yml): cập nhật, rollback và kiểm tra bắt buộc.
- [mẫu Nginx](deploy/nginx.quangit.conf.example), [RELEASE.md](RELEASE.md): proxy và quy trình phát hành.

Không đưa cấu hình bí mật thực tế vào tài liệu. Các hướng dẫn phase/migration cũ là lịch sử; dùng file này làm điểm bắt đầu cho cài VPS mới.
