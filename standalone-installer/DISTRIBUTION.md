# ISMD5 Standalone — Online / Offline / Developer transport (v0.2 preview)

This is **artifact verification and isolated staging, NOT application installation**. It does **not** start Docker, create users, change `/etc`, change aaPanel/Nginx, install packages, or run scripts obtained from a bundle. Use only on an isolated test VPS or review environment. The existing `install.sh` remains read-only and checks host compatibility separately.

## Cài từ gói offline đã ký

Luồng cài này dùng gói ngoài của `offline_bundle.py` trên Ubuntu 24.04 LTS x86_64
với Nginx hệ thống. Các lệnh ZIP preview v0.2 bên dưới vẫn dùng để kiểm tra hoặc
staging riêng. Gói ngoài chứa ZIP phát hành nguyên bản, bằng chứng Sigstore cho
app và ZIP, ba đồ thị OCI đã ghim digest, các gói Ubuntu và Docker, cùng
`install.sh` và `client.py`. Chứng chỉ và khóa HTTPS do quản trị viên cấp tại
máy đích.

### Chuẩn bị trên máy publisher

- Stage bản đã ký và đủ OCI cho app, MongoDB, Redis bằng `--mirror-databases`.
  Thư mục theo commit sẽ có `oci`, `oci-mongodb` và `oci-redis`.
- Chuẩn bị thư mục `.deb` từ repository Ubuntu 24.04 và Docker đã xác minh.
  Lấy Docker Engine, Docker CLI, containerd, Compose, Nginx và đầy đủ gói phụ
  thuộc còn thiếu so với ảnh Ubuntu dùng làm máy đích.
- Dùng Sigstore trusted root công khai khớp pin trong client. Lấy bản
  [trusted root đã ghim](https://tuf-repo-cdn.sigstore.dev/targets/6494e21ea73fa7ee769f85f57d5a3e6a08725eae1e38c755fc3517c9e6bc0b66.trusted_root.json).

```bash
python3 standalone-installer/offline_bundle.py \
  --release /path/to/releases/COMMIT \
  --packages /path/to/ubuntu-24.04-amd64-debs \
  --trusted-root /path/to/trusted_root.json \
  --publisher-key /secure/path/publisher.pem \
  --output /path/to/ismd5-standalone-offline.zip
```

Ghi lại SHA-256 chương trình xuất, rồi chuyển ZIP tới máy đích qua nguồn phát
hành tin cậy. Có thể dùng cặp script/client đã lấy từ kênh tin cậy trước đó.
Nếu dùng cặp có trong gói, đối chiếu SHA-256 toàn ZIP theo thông tin publisher
cung cấp độc lập trước khi tách và chạy script. Nếu gói vượt kích thước cho phép
của một tài sản GitHub Release, dùng thêm `--parts-dir /path/to/parts` để tách
thành các tệp dưới giới hạn GitHub. Chuyển đầy đủ thư mục gồm các phần, chữ ký,
manifest và khóa công khai. Máy đích có thể truyền thư mục đó vào
`--offline-bundle`. Client xác minh thứ tự, kích thước, checksum từng phần và
checksum ZIP ghép lại trước khi kiểm tra chữ ký của gói cài.

### Kiểm tra và cài trên máy đích

```bash
unzip -j ismd5-standalone-offline.zip install.sh client.py -d ismd5-offline-tools
bash ismd5-offline-tools/install.sh --offline-bundle ismd5-standalone-offline.zip --check
sudo bash ismd5-offline-tools/install.sh --offline-bundle ismd5-standalone-offline.zip \
  --domain app.example.com --tls-certificate fullchain.pem --tls-key privkey.pem --tls-ca local-ca.pem
```

Có thể bỏ `--tls-ca` nếu chứng chỉ đã được CA hệ thống tin cậy. Đặt tên miền
trong DNS nội bộ hoặc tệp hosts của thiết bị sẽ mở `/setup`. Bộ cài xác minh TLS
và readiness qua loopback bằng SNI của tên miền. Nginx dùng chứng chỉ cấp sẵn,
quản trị viên quản lý việc gia hạn. Gói cần Python 3 và OpenSSL có sẵn để bắt đầu
xác minh. Quá trình cài dùng APT ở chế độ không tải và registry tạm trên loopback
để nạp đúng các digest đã ký.

Để cập nhật offline, publisher đóng gói bản mới với `--source` trỏ vào checkout
đúng commit mới và `--previous-commit` là commit hiện cài. Máy đích cần gói cũ
và gói mới rồi chạy client mới với `--offline-update --offline-bundle NEW.zip
--previous-bundle OLD.zip --domain app.example.com`. Updater giữ chứng chỉ,
MongoDB và Redis, đồng thời dùng lại kiểm tra migration, backup và rollback.

## Choose a source (interactive terminal)

```bash
bash standalone-installer/launcher.sh
```

It offers **Online (HTTPS)**, **Offline ZIP**, and **Developer GitHub**. It then runs the existing Docker-mode read-only host preflight. Supply a *new* application domain, never one already managed by aaPanel. The developer source is restricted to GitHub HTTPS/SSH URLs or an absolute local Git repository. The remote GitHub repository may be private; configure appropriate SSH/read-only access beforehand. Never place tokens or passwords in a URL or command line.

## Online bundle

The public release service must publish an immutable ZIP and an independently trusted SHA-256. This preview does **not** publish URLs or release artifacts, nor does it provide signed manifests. HTTPS alone is not enough to protect against a compromised release origin; operators must verify the ZIP checksum from a trusted, independent source.

```bash
python3 standalone-installer/distribution.py --source online \
  --url https://releases.example.com/ismd5-standalone-1.69.7.zip \
  --sha256 <64-character-trusted-sha256> --verify

# Stages files to a fresh directory, NEVER executes them:
python3 standalone-installer/distribution.py --source online \
  --url https://releases.example.com/ismd5-standalone-1.69.7.zip \
  --sha256 <64-character-trusted-sha256> \
  --prepare --target /tmp/ismd5-test-stage-1697
```

The `releases.example.com` URL is illustrative and is not currently hosted. Only HTTPS downloads and HTTPS redirects are accepted; every bundle file is checked against the manifest's SHA-256. This preview uses downloaded temporary files during verification but changes no system configuration.

## Offline ZIP

```bash
python3 standalone-installer/distribution.py --source offline \
  --bundle /home/ubuntu/ismd5-standalone-1.69.7.zip --verify

python3 standalone-installer/distribution.py --source offline \
  --bundle /home/ubuntu/ismd5-standalone-1.69.7.zip \
  --prepare --target /home/ubuntu/ismd5-staged
```

Offline staging does not require Internet, Docker, Node.js, MongoDB, or Nginx. The ZIP must contain `manifest.json` with hashes for every file. Archives are rejected on path traversal, symlink entries, duplicates, unsupported compression, missing data, hash mismatch, excessive size, or target overwrite.

**A ZIP containing only installer scripts is not a fully offline application distribution.** A complete offline payload needs three verified image archives (ISMD5 App, MongoDB, Redis), compatible with the target machine. The tool reports `offlinePayloadComplete=true` only when all three archives are *present and checksum-verified*. This is an archive-content signal, **not** proof that Docker image loading or the application deployment works. It does not run `docker image load`.

## Developer GitHub (exact commit)

Use `GITHUB_REPOSITORY` and `GITHUB_SHA` from the same trusted run. Outside Actions, supply the selected repository’s verified full name and exact commit SHA.

```bash
python3 standalone-installer/distribution.py --source developer \
  --repo "git@github.com:${GITHUB_REPOSITORY:?}.git" \
  --commit "${GITHUB_SHA:?}" \
  --prepare --target /home/ubuntu/ismd5-source-preview
```

This fetches a pinned commit into a temporary Git checkout, confirms the commit identity, and creates a non-executable snapshot in a **new** destination. `.git` metadata and remote credentials are not copied. It does not run source code, `npm`, or Docker. `--verify` fetches and checks in temporary storage without retaining a checkout.

## Creating a ZIP release

Run from a checked-out, CI-reviewed application commit. The packaging script does not call GitHub, publish registry images, build Docker images, sign artifacts, or contact a VPS.

```bash
python3 standalone-installer/package.py \
  --root . --version 1.69.7 \
  --commit <exact-40-character-git-sha> \
  --output /tmp/ismd5-installer-preview.zip

# To include independently verified image archives for eventual offline deployment:
python3 standalone-installer/package.py \
  --root . --version 1.69.7 \
  --commit <exact-40-character-git-sha> \
  --app /tmp/ismd5-app.tar \
  --mongodb /tmp/mongodb.tar \
  --redis /tmp/redis.tar \
  --output /tmp/ismd5-complete-preview.zip
```

The packager produces reproducible ZIP entry names, ordering and timestamps. It prints the release ZIP SHA-256 and size to stdout. The release publisher must verify exact-head CI status, record pinned Docker image digests, publish an authenticated signed release, and distribute the artifact checksum via a trusted channel. This separate step is **not implemented** in v0.2.

## Safety, ownership, and future installation gates

- `--verify` and `--prepare` are the only artifact operations. No `--apply`, no `sudo`, no service mutations, and no load-balance hooks.
- `--prepare` only writes to an **unused** staging directory with an existing parent; refuses production/system paths including `/etc`, `/usr`, `/var`, `/www`, `/opt`, `/root`.
- The source checkout never receives elevated permissions. Staged files have owner-only permission `0600` (not marked executable); treat them as untrusted until operator review.
- The host `--dry-run` can detect existing aaPanel Nginx but intentionally never writes vhosts or touches other websites.
- The next execution phase requires a separate `--apply` PR, stronger distribution trust (signature verification), Docker image digest pinning, authenticated isolated MongoDB, staged Nginx/aaPanel config with diff/backup/`nginx -t`/rollback, exclusive resource ownership, tests on pristine and aaPanel test VPS, and explicit operator confirmation.
- Keep this work on a **Draft** PR; the repository's auto-merge workflow can trigger production deployment after a normal merge.

## Verification

```bash
bash -n standalone-installer/launcher.sh
python3 -m py_compile standalone-installer/distribution.py standalone-installer/package.py
node --test test/unit/standaloneDistribution.test.js
```

## Registry-backed online deployment (metadata only in v0.2)

The release builder can record immutable image digests for all three services. Docker will eventually pull these from the registry during an explicitly approved `--apply`; **v0.2 does not pull, load, or run any image**. Unpinned tags such as `:latest` are rejected. The actual digests must come from the successful signed CI release for exactly the selected commit; replace all placeholders below with real published immutable digests.

```bash
python3 standalone-installer/package.py \
  --root . --version 1.69.7 --commit <exact-40-character-sha> \
  --registry-app "ghcr.io/<owner>/<repository>-standalone@sha256:<64-hex-image-digest>" \
  --registry-mongodb docker.io/library/mongo@sha256:<64-hex-image-digest> \
  --registry-redis docker.io/library/redis@sha256:<64-hex-image-digest> \
  --output /tmp/ismd5-online-preview.zip
```

An online bundle may include registry image references without offline image TAR archives; `registryImagesPinned` reports whether every service reference is immutable. An offline bundle must include the archive bytes for deployment without network access. Credentials for private registries stay in the operator's Docker credential store; never place them in the manifest.
