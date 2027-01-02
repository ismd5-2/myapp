#!/usr/bin/env bash
# Bootstrap ISMD5 from this source tree using the stock Docker Compose project.
set -Eeuo pipefail

fail() { printf 'Lỗi: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'HELP'
Cài ISMD5 từ mã nguồn trên máy Linux x86_64.

  sudo bash install.sh
  sudo bash install.sh --port 3100
  sudo bash install.sh --url https://app.example.com

  --port N    Cổng loopback của app, mặc định 3000
  --url URL   Origin HTTPS nếu đã có reverse proxy, mặc định http://localhost:<port>
  --help      Hiện hướng dẫn

Tự cài Docker Engine, Buildx và Compose khi cần trên Ubuntu 22.04/24.04.
VPS mới dùng root và systemd tự chạy Pusher riêng tại rt.<tên miền ứng dụng>.
Xem docs/REALTIME_APPS.md để chọn tên miền khác hoặc tắt trước khi cài.
Máy Linux đã có Docker có thể chạy với tài khoản có quyền dùng Docker.
Với quyền root, tự chuẩn bị njs và bổ sung chuyển tiếp SSE trên Nginx trỏ đúng cổng app.
HELP
}

port=''
app_url=''
while (($#)); do
  case "$1" in
    --port|--url)
      [[ ${2:-} && $2 != -* ]] || fail "$1 cần giá trị."
      if [[ $1 == --port ]]; then port=$2; else app_url=$2; fi
      shift 2
      ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Tùy chọn không hợp lệ: $1. Xem --help." ;;
  esac
done

if [[ $port ]]; then
  [[ $port =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)) || fail 'Cổng phải nằm trong khoảng 1–65535.'
fi
if [[ $app_url ]]; then
  [[ $app_url =~ ^https://[a-zA-Z0-9.-]+(:[1-9][0-9]{0,4})?/?$ ]] || fail '--url phải là origin HTTPS.'
  app_url=${app_url%/}
fi

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd -- "$root"
install_compose=ops/source-install/compose.yml
pusher_compose=ops/source-install/pusher.yml
pusher_files=()
unset QRT_INSTALL_HOST
for file in Dockerfile docker-compose.yml "$install_compose" package-lock.json .env.example deploy/mongo-init.js scripts/nginx-manager-host.py standalone-installer/{nginx_update.py,production-update.mjs}; do
  [[ -f $file ]] || fail "Thiếu $file. Hãy giải nén đầy đủ mã nguồn GitHub."
done
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail 'Bộ cài nguồn yêu cầu Linux x86_64.'
grep -qw avx /proc/cpuinfo || fail 'MongoDB 8 yêu cầu CPU có AVX.'

docker_local() {
  env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH \
    -u COMPOSE_FILE -u COMPOSE_PROJECT_NAME -u COMPOSE_PROFILES \
    docker --host=unix:///var/run/docker.sock "$@"
}

ubuntu_admin() {
  local id version
  id=$(. /etc/os-release; printf '%s' "${ID:-}")
  version=$(. /etc/os-release; printf '%s' "${VERSION_ID:-}")
  [[ $id == ubuntu && ( $version == 22.04 || $version == 24.04 ) ]] ||
    fail 'Cài công cụ tự động hỗ trợ Ubuntu 22.04/24.04. Máy Linux khác cần Docker, Compose v2, Buildx, curl, openssl, python3 và flock.'
  ((EUID == 0)) || fail 'Cần quyền cài công cụ. Chạy lại bằng sudo bash install.sh.'
}

missing=()
for entry in curl:curl openssl:openssl python3:python3 flock:util-linux; do
  command -v "${entry%:*}" >/dev/null || missing+=("${entry#*:}")
done
if ((${#missing[@]})); then
  ubuntu_admin
  apt-get update
  apt-get install -y --no-remove --no-install-recommends "${missing[@]}"
fi

exec 9<"$root"
flock -n 9 || fail 'Bộ cài đang chạy ở thư mục này.'

ensure_docker() {
  local codename architecture fingerprint
  local -a packages=()
  if command -v docker >/dev/null; then
    docker_local info >/dev/null 2>&1 || fail 'Docker đã có nhưng không truy cập được socket cục bộ. Kiểm tra dịch vụ và quyền Docker.'
    docker_local compose version >/dev/null 2>&1 || packages+=(docker-compose-plugin)
    docker_local buildx version >/dev/null 2>&1 || packages+=(docker-buildx-plugin)
    ((${#packages[@]})) || return 0
  else
    packages=(docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin)
  fi

  ubuntu_admin
  codename=$(. /etc/os-release; printf '%s' "$VERSION_CODENAME")
  architecture=$(dpkg --print-architecture)
  printf 'Đang cài công cụ Docker…\n'
  apt-get update
  apt-get install -y --no-remove --no-install-recommends ca-certificates curl gnupg
  if ! grep -Fqs 'download.docker.com/linux/ubuntu' /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; then
    local key
    key=$(mktemp)
    (
      trap 'rm -f -- "$key"' EXIT
      curl -fsSL --retry 3 https://download.docker.com/linux/ubuntu/gpg -o "$key"
      fingerprint=$(gpg --batch --show-keys --with-colons "$key" | awk -F: '$1 == "fpr" && !seen++ {print $10}')
      [[ $fingerprint == 9DC858229FC7DD38854AE2D88D81803C0EBFCD88 ]] || fail 'Khóa kho Docker không khớp fingerprint.'
      install -d -m 0755 /etc/apt/keyrings
      install -m 0644 "$key" /etc/apt/keyrings/ismd5-docker.asc
      printf 'Types: deb\nURIs: https://download.docker.com/linux/ubuntu\nSuites: %s\nComponents: stable\nArchitectures: %s\nSigned-By: /etc/apt/keyrings/ismd5-docker.asc\n' \
        "$codename" "$architecture" > /etc/apt/sources.list.d/ismd5-docker.sources
    )
    apt-get update
  fi
  apt-get install -y --no-remove --no-install-recommends "${packages[@]}"
  if [[ ${packages[0]} == docker-ce ]]; then systemctl enable --now docker; fi
  docker_local info >/dev/null || fail 'Docker chưa sẵn sàng.'
  docker_local buildx version >/dev/null || fail 'Thiếu Docker Buildx.'
}

ensure_docker
compose() {
  docker_local compose --project-directory "$root" --env-file "$root/.env" \
    -f "$root/docker-compose.yml" -f "$root/$install_compose" "${pusher_files[@]}" "$@"
}
compose_version=$(docker_local compose version --short)
if ! printf '2.24.4\n%s\n' "${compose_version#v}" | sort -V -C; then
  fail 'Bộ cài cần Docker Compose 2.24.4 trở lên. Hãy cập nhật plugin Docker Compose.'
fi

if [[ ! -e .env && ! -L .env ]]; then
  port=${port:-3000}
  app_url=${app_url:-http://localhost:$port}
  project_hash=$(printf '%s' "$root" | sha256sum)
  project="ismd5-${project_hash:0:12}"
  # Refuse a second project if the original .env disappeared.
  for candidate in "$project" "quangit-${project_hash:0:12}"; do
    project_label="label=com.docker.compose.project=$candidate"
    [[ -z $(docker_local volume ls -q --filter "$project_label") &&
       -z $(docker_local ps -aq --filter "$project_label") ]] || fail 'Đã có dữ liệu của bản cài này. Khôi phục .env gốc trước khi chạy tiếp.'
  done

  pusher_host=''
  if ((EUID == 0)) && [[ -d /run/systemd/system ]]; then
    pusher_host=$(python3 -I standalone-installer/pusher_host.py host "$app_url")
  else
    printf 'Pusher tự động cần cài bằng root trên VPS dùng systemd.\n' >&2
  fi
  (
    umask 077
    staged=$(mktemp .env.install.XXXXXX)
    trap 'rm -f -- "$staged"' EXIT
    jwt=$(openssl rand -hex 48)
    totp=$(openssl rand -hex 32)
    trust_proxy=false
    if [[ $app_url == https://* ]]; then trust_proxy=1; fi
    while IFS= read -r line || [[ $line ]]; do
      case "$line" in
        APP_NAME=*) line=APP_NAME=ISMD5 ;;
        APP_URL=*) line="APP_URL=$app_url" ;;
        JWT_SECRET=*) line="JWT_SECRET=$jwt" ;;
        TOTP_ENCRYPTION_KEY=*) line="TOTP_ENCRYPTION_KEY=$totp" ;;
        TRUST_PROXY=*) line="TRUST_PROXY=$trust_proxy" ;;
        UPDATE_SSH_KEY_PATH=*) line=UPDATE_SSH_KEY_PATH=./.env.install-updater-key ;;
      esac
      printf '%s\n' "$line"
    done < .env.example > "$staged"
    files=$install_compose
    if [[ $pusher_host ]]; then
      files="$files:$pusher_compose"
      printf '\nQRT_INSTALL_HOST=%s\n' "$pusher_host" >> "$staged"
    fi
    printf '\nCOMPOSE_FILE=docker-compose.yml:%s\nCOMPOSE_PROJECT_NAME=%s\nAPP_HOST_PORT=%s\n' \
      "$files" "$project" "$port" >> "$staged"
    [[ ! -L .env.install-updater-key ]] || fail 'Đường dẫn tệp updater dự phòng không hợp lệ.'
    if [[ ! -e .env.install-updater-key ]]; then
      (set -o noclobber; : > .env.install-updater-key)
    fi
    [[ -f .env.install-updater-key && ! -s .env.install-updater-key ]] || fail 'Tệp updater dự phòng phải là tệp thường rỗng.'
    chmod 0644 .env.install-updater-key
    ln -- "$staged" .env
  )
fi
[[ -f .env && -r .env ]] || fail 'Không đọc được tệp .env.'

if [[ -e .git ]] && command -v git >/dev/null; then
  RELEASE_SHA=$(git -c safe.directory="$root" rev-parse --verify HEAD)
  export RELEASE_SHA
fi

if grep -Fxq "COMPOSE_FILE=docker-compose.yml:$install_compose:$pusher_compose" .env; then
  pusher_files=(-f "$root/$pusher_compose")
fi
settings=$(compose config --format json | python3 -c '
import json, os, re, sys
project = json.load(sys.stdin)
app = project["services"]["app"]
ports = app.get("ports", [])
if len(ports) != 1 or ports[0].get("host_ip") != "127.0.0.1" or ports[0].get("target") != 3000:
    sys.exit("Lỗi: Compose phải công bố app trên cổng loopback.")
port = ports[0]["published"]
env = app["environment"]
url = env["APP_URL"].rstrip("/")
if url not in (f"http://localhost:{port}", f"http://127.0.0.1:{port}") and not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::[1-9][0-9]{0,4})?", url):
    sys.exit("Lỗi: APP_URL phải khớp cổng loopback hoặc là origin HTTPS.")
if not env["MONGO_URI"].startswith("mongodb://mongodb:27017/") or env["REDIS_URL"] != "redis://redis:6379":
    sys.exit("Lỗi: Bộ cài nguồn dùng MongoDB và Redis nội bộ của Compose.")
if len(env["JWT_SECRET"]) < 32 or re.search(r"replace|change|secret|password", env["JWT_SECRET"], re.I):
    sys.exit("Lỗi: JWT_SECRET còn là giá trị mẫu hoặc quá ngắn.")
if not re.fullmatch(r"[0-9a-fA-F]{64}", env["TOTP_ENCRYPTION_KEY"]):
    sys.exit("Lỗi: TOTP_ENCRYPTION_KEY phải có 64 ký tự hex.")
key = next((v.get("source") for v in app.get("volumes", []) if v["target"] == "/run/secrets/system_update_key"), None)
if not key or not os.path.isfile(key):
    sys.exit("Lỗi: UPDATE_SSH_KEY_PATH phải trỏ tới một tệp thường đã tồn tại.")
print(port)
print(url)
print(project["name"])
print(env.get("REALTIME_APPS_HOST", ""))
')
mapfile -t config <<< "$settings"
[[ -z $port || $port == "${config[0]}" ]] || fail 'Cổng khác với cấu hình đã lưu. Sửa APP_HOST_PORT và APP_URL trong .env.'
[[ -z $app_url || $app_url == "${config[1]}" ]] || fail 'URL khác với cấu hình đã lưu. Sửa APP_URL trong .env.'

[[ ! -L error-pages && ( ! -e error-pages || -d error-pages ) ]] || fail 'Đường dẫn error-pages không phải thư mục an toàn.'
mkdir -p error-pages
build=()
if [[ -z $(compose images -q app) ]]; then build=(--build); fi
printf 'Đang chuẩn bị và khởi động ISMD5, MongoDB và Redis…\n'
if ! compose up -d "${build[@]}" --wait --wait-timeout 300 app; then
  compose ps -a
  printf 'Xem nhật ký bằng docker compose -f docker-compose.yml -f %s logs --tail=80 app mongodb redis\n' "$install_compose" >&2
  fail 'Ứng dụng chưa sẵn sàng. Chạy lại bộ cài sau khi xử lý lỗi.'
fi
[[ $(compose exec -T redis redis-cli ping) == PONG ]] || fail 'Redis chưa phản hồi.'
local_url="http://127.0.0.1:${config[0]}"
for endpoint in health ready; do
  curl --noproxy '*' -fsS --max-time 10 "$local_url/api/system/$endpoint" >/dev/null ||
    fail "Kiểm tra $endpoint thất bại."
done
python3 -I standalone-installer/nginx_update.py || fail 'Thiết lập njs thất bại. Kiểm tra Nginx và chạy lại bộ cài.'
python3 -I scripts/nginx-manager-host.py --notifyvn "${config[1]}" "${config[0]}" ||
  fail 'Không thể cấu hình Nginx cho NotifyVN. Kiểm tra nginx -t và chạy lại bộ cài.'
setup_status=$(curl --noproxy '*' -fsS --max-time 10 -o /dev/null -w '%{http_code}' "$local_url/setup")
case "$setup_status" in
  200) printf 'ISMD5 đã sẵn sàng. Trang thiết lập lần đầu: %s/setup\n' "${config[1]}" ;;
  3??) printf 'ISMD5 đã sẵn sàng: %s\n' "${config[1]}" ;;
  *) fail 'Trang thiết lập chưa sẵn sàng.' ;;
esac

if [[ ${QUANGIT_VPN_ENABLED:-0} == 1 ]]; then
  python3 -I standalone-installer/vpn_host.py install "${config[2]}"
fi
if ((${#pusher_files[@]})); then
  ((EUID == 0)) || fail 'Chạy lại bộ cài bằng root để duy trì Pusher.'
  python3 -I standalone-installer/pusher_host.py source "${config[2]}" "${config[3]}"
fi
