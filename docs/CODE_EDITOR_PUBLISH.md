## Code Editor 1.130.1 · Nguồn Git và SHA / Git source and SHA

Khi host agent được cấu hình, Code Editor dùng nguồn Git kể cả khi UPDATE_SSH_ENABLED không được khai báo (mặc định bật như Cập nhật); false vẫn vô hiệu hóa kết nối và bản standalone không có cấu hình host dùng nguồn local. Đồng bộ và chuẩn bị Push đọc lại SHA main từ host, đối chiếu toàn cây Git, giữ file nháp đã sửa và dừng trước khi ghi nếu có xung đột. Nếu main GitHub tiến trong lượt, bước **Kiểm tra SHA của main** hoặc kiểm tra lại trước Push dừng với lý do riêng; đồng bộ lại, kiểm tra file rồi thử mới. Không xóa nháp, không cần cấp thêm quyền App. Host vẫn cần mirror origin/main cập nhật qua pipeline, và các gate CI/merge/deploy giữ nguyên.

With a configured host agent, Code Editor uses Git source even when UPDATE_SSH_ENABLED is unset (default enabled as in Updates); false still disables the connection and standalone without host configuration remains local. Sync and publication preparation reread the host main SHA, reconcile the complete Git tree, preserve saved edits and stop before writes on conflicts. If GitHub main advances, the separate **Verify main source SHA** or the recheck before push stops with a distinct reason. Sync, review files and retry; do not delete drafts or grant additional App permissions. The host mirror origin/main still needs to be kept current by the existing pipeline; CI/merge/deploy gates are unchanged.

## Theo dõi tiến độ / Follow progress

Khi chạy **Push GitHub**, **Áp dụng Docker** hoặc **Kiểm tra mã**, xem phần trăm và trạng thái từng bước ngay dưới các nút thao tác. Phần trăm dựa trên số bước áp dụng đã hoàn tất. Bước đang chạy được tô nổi, bước lỗi hiển thị màu đỏ và bước bỏ qua có nhãn riêng. Chọn **Nhật ký** để xem các mốc, hoặc chọn **Dựng runner và cài dependency**, **Kiểm tra mã nguồn**, **Chạy test** và các bước cuối để xem đầu ra. Khung log tự theo dòng mới khi đang ở cuối. Nếu đang đọc dòng cũ, bấm **Đến dòng mới nhất** để theo dõi tiếp. Tải lại trang hoặc kết nối lại sẽ đồng bộ lượt hiện tại. Mở **Lịch sử phát hành** để đọc các trang log còn lưu. Mỗi bước giữ tối đa 256 KiB log đã che thông tin nhạy cảm.

When you run **Push to GitHub**, **Apply with Docker**, or **Run source checks**, follow the percentage and step status below the action buttons. Progress counts completed applicable steps. The current step is highlighted, failed steps appear in red, and skipped steps have their own label. Open **Log** for milestones or select the runner, source checks, tests, or release stages for output. The log follows new lines while you are at the bottom. Use **Jump to latest** after reading earlier lines. Reloading or reconnecting resynchronizes the current run. Open **Release history** to page through retained output. Each step retains up to 256 KiB of redacted logs.

Trong **Hệ thống → Phát hành → Cập nhật**, mở lượt **Deploy Production** để theo dõi các mốc ở VPS, kết quả từng bước BuildKit và xác minh phiên bản đang chạy. Mở liên kết của lượt chạy để đọc nhật ký đầy đủ trên GitHub Actions.

In **System → Releases → Updates**, open a **Deploy Production** run to follow host milestones, individual BuildKit step results, and runtime verification. Open the run link for the full GitHub Actions log.

Khung tiến trình tự mở khi tác vụ vào hàng đợi hoặc đang chạy. Khi tác vụ kết thúc, khung thu gọn còn tiêu đề, trạng thái và phần trăm. Bấm **Xem tiến trình** để mở lại. Nhật ký hiển thị mỗi mục trên một dòng.

Progress expands when a job is queued or running. A finished job shows a compact summary with its title, status and percentage. Select **View progress** to open it again. The log displays each entry on its own line.

## Code Editor 1.86.0

Trong hộp thoại **Push GitHub**, nhập tiêu đề commit (một dòng, tối đa 120 ký tự) và mô tả chi tiết nếu cần (tối đa 4.000 ký tự, hỗ trợ nhiều dòng). Pull request và commit sau squash merge lên `main` dùng nội dung đã nhập. Khi tiếp tục bước tạo pull request, hộp thoại hiển thị nội dung đã gửi của commit trên nhánh hiện có.

In **Push GitHub**, enter a single-line commit message (up to 120 characters) and an optional multiline description (up to 4,000 characters). The pull request and the squash commit on `main` use these details. When resuming PR creation, the dialog displays the submitted details for the existing branch commit.

Xem diff, SHA production và gốc bản nháp trước khi Áp dụng Docker hoặc Push GitHub. Push hiển thị repository và nhánh đích. Nếu đổi cấu hình trong lúc hộp thoại mở, xem lại đích trước khi xác nhận lần nữa. Nếu GitHub đã nhận nhánh nhưng bước mở pull request thất bại, thử lại với bản nháp và đích cũ để tiếp tục cùng biên nhận. Host đọc lại đúng SHA của nhánh, đối chiếu PR hiện có với bot và kiểm tra lại CI trước khi merge. Lịch sử giữ tối đa 20 lượt đã kết thúc cùng lượt hiện tại. Dùng Quản lý cập nhật để xem các phiên bản đủ điều kiện hoàn tác.

Review diffs, the draft base and production SHA before Applying Docker or Pushing GitHub. Push also shows the active repository and target branch. If the repository changes while the dialog is open, review the new destination. Retry an interrupted PR creation with the same draft and target to reuse its receipt. The host verifies the exact remote branch SHA and existing PR identity before continuing through GitHub CI. Release history retains the current receipt and up to 20 past receipts. Open Update Management to review eligible rollback versions.

## GitHub App và repository public — 1.83.0

Push dùng chính sách repository production chung cho public/private, vẫn ràng buộc ID kho, nhánh main, đúng head/base SHA, cùng repository và danh tính bot được xác minh từ App đã cấu hình. Bộ credential được đọc cùng revision từ vault host. Khi lỗi, UI giữ nguyên bản nháp và hiển thị reason/step thay vì quy mọi lỗi thành thiếu quyền GitHub. Cấu hình App nằm ở Hệ thống nâng cao → GitHub → Cấu hình GitHub; xem [hướng dẫn](GITHUB_APP_MANAGEMENT.md). Các gate CI/merge/deploy, sandbox không mạng/không secret và trạng thái chưa xác định khi mất phản hồi giữ nguyên.

# Code editor: batch publication (2026-10-27)

## Edit and review

- Search the workspace by file name/path with **Ctrl/⌘+P**, or choose the content search mode.
- **Ctrl/⌘+S** saves the current tab. **Save all** or **Ctrl/⌘+Shift+S** saves each edited tab using its own revision. An unsuccessful save leaves that tab open and dirty.
- **Compare with saved** opens a read-only diff of unsaved edits. **Changed files** also provides diffs for saved additions, edits and deletions.
- The editing menu contains Find, Replace, Go to line, and local display preferences. Only the visual preferences are stored in the browser.
- **Apply with Docker** shows the exact saved batch and explains the required tests. A declined save, conflict or incomplete save stops the release request.

## Áp dụng mã nguồn / Apply source

**Đồng bộ mã nguồn hệ thống** lấy cây tệp từ commit Git của repository production. Code Editor mở tệp văn bản để sửa và cho phép thay thế tệp nhị phân qua tải lên có xác nhận. Bản nháp có thể gồm file ẩn thuộc repository, workflow, Android, Dockerfile, Compose và các script. Git metadata, credential và dữ liệu chạy vẫn thuộc máy chủ.

**Áp dụng Docker** bắt buộc kiểm thử đúng bản nháp đã xác nhận trong container cách ly. Runner lấy bộ kiểm tra và workflow kiểm chứng từ commit gốc, còn dependency từ manifest của bản nháp. Nếu có thay đổi web, hệ thống build từ ứng viên đã kiểm thử. Workflow GitHub, Android và cấu hình do máy chủ quản lý được ghi là chờ phát hành riêng. Khi cả lô chỉ gồm các tệp này, biên nhận hoàn tất kiểm thử và bỏ qua rollout web. Compose của repository được xác minh cú pháp. Production sử dụng cấu hình Compose đã được xác minh theo quy trình quản trị máy chủ. Rollout web cần commit gốc trùng checkout đang hoạt động trên primary.

**Sync system source** loads the production repository at a specific Git commit. Edit text, or confirm an upload to replace a binary. Drafts can include tracked dotfiles, workflows, Android source, Dockerfile, Compose and scripts. Git metadata, server credentials and runtime data belong to the host.

**Apply with Docker** requires tests on the confirmed draft in an isolated container. It uses checks from the base commit and dependencies from the draft. Web changes build from the checked candidate. GitHub workflows, Android changes and host-managed configuration are recorded as pending their own release. A pending-only batch completes checks and skips web rollout. The repository Compose file is syntax-checked. Production uses its separately verified host Compose configuration. A web rollout requires the candidate's Git base to match the active primary checkout.

A direct AWS release keeps the host Git checkout canonical and gives the running image its own local release SHA, base Git SHA, and source digest. The operation does not certify a GitHub commit. A signed-in operator can see the test decision, exit status and bounded, redacted logs for runner setup, source checks and Docker rollout. The previous image is restored after a failed cutover. When recovery needs operator attention, use the existing AWS recovery command with the interrupted local SHA shown in the receipt. A subsequent GitHub deployment must include the active direct changes at those paths. A repeat Apply uses the full saved draft from the same workspace. Resume from that workspace while its direct release is active.

Entry: Admin → Advanced System → Code editor, /admin?tab=core&coreTab=codeEditor. The v1 direct link remains compatible.

Save only writes account-private drafts. Changed files shows saved additions, modifications and deletions compared with the source baseline. Save all open edits before using Push GitHub. Review the selected paths and destination before confirming. There is no per-save push or typing timer that releases code. When production verifies that a merged change needs no web rollout, Push GitHub reports the new Git revision and updates the draft baseline.

## Draft synchronization and clearing (2026-11-03)

Admin Sync system source compares each draft hash with its previous source baseline and the deployed source. Untouched paths refresh, private edits survive, new source files are added, and conflicting edits/deletions are recorded without overwrite. The current release SHA/hash snapshot is used for subsequent publication, but unresolved conflicts stop publication until explicitly acknowledged (Keep draft) or replaced from deployed source (Use deployed). The former intentionally selects the private edit as the desired change; the latter backs up the existing draft to local file history.

Clear entire draft downloads a draft ZIP first, asks for literal DELETE and verifies a current workspace content revision on the server. It refuses while editor publication is active/unknown or a terminal workspace is running, and only operates on the requesting account's draft. The active workspace loses its files, history and private recovery data. Git and production remain unchanged. The regular ZIP omits hidden history; users should verify the browser download before confirming deletion. Both controls follow the existing recent-auth/CSRF/audit requirements and work independently of production deployment.

## Release path

The app requires layout.code on every editor endpoint and updates.write, recent authentication, CSRF and an audit intent for publication. It creates an owner-private receipt before sending the fixed editor-publish command through the existing fingerprint-pinned forced SSH connection. The host token never enters the app container or browser.

The host validates paths, base SHA, before hashes, limits and obvious private keys/provider tokens. It creates a separate git worktree, runs source checks in a non-root offline Docker sandbox without credentials or socket, pushes a new editor/<receipt> branch and opens one PR. All discovered exact-head PR workflow runs must finish successfully, including CI Fast checks and Native contract tests. No Full CI is dispatched. An SHA-guarded squash merge respects repository protection. Existing main CI and Deploy Production perform rollout; the receipt becomes deployed only after successful exact-SHA deployment plus live health/readiness.

**Push GitHub** submits the reviewed set of saved changes through a branch and pull request. GitHub App workflow permission is requested only for changes under `.github/workflows/`. Publishing changes to release controls requires an Admin. For changes to release controls, the editor opens a PR after independent checks. The PR follows the repository's review and merge rules. Refresh the receipt after the merged commit is visible on the production host's Git mirror to advance the workspace base. Lone web changes continue through the existing exact-head CI and automatic merge path.

For delegated editors, a batch is limited to 100 changed files and 12 MiB total. The full source snapshot is shared by workspaces on the same version. Generated host state, credentials and runtime uploads are out of scope.

## Receipts and synchronization

The draft `.baseline.json` records source hashes and SHA. The receipt in `.publication.json` keeps the submitted changes and the expected source hashes after applying that selection. Unselected paths keep their previous source hashes. Both are hidden from file operations, export, search and download. On verified deployment the submitted snapshot becomes the new baseline, so drafts saved during an in-flight release remain pending. A lost SSH response is unknown and reconciles the same receipt; a second click while active does not submit another branch.

Each owner has one active submission; the host serializes releases globally and returns a stopped busy receipt for competing jobs. The app reconciles active receipts server-side and sends account-scoped Socket.IO status updates; HTTP is initial load, manual Refresh release and reconnect only. Reload resumes observation. Host worker state lives outside the app container and survives app rollout. A host reboot/interrupted worker requires operator reconciliation; never infer failure from a missing response.

On newer deployed source, untouched draft files can be refreshed by comparing old baseline, draft and current source. A file changed differently on both sides stops with a conflict; preserve/export and resolve it. After merge but failed deployment use the existing Updates/retry/rollback procedure, not another publication of an obsolete base. Never reset a private workspace to resolve conflicts without preserving drafts.

## Host installation and recovery

The deployment and updater install scripts/code-editor-publish.php with the existing GitHub App provisioning helper. Push GitHub issues an installation token scoped to the active public or private production repository and requests Contents write, Pull requests write and Actions read. The host verifies the repository ID, name and default branch, checks GitHub main before producing the candidate and again before publishing, and supplies the token to Git only for HTTPS credentials for that repository. The same App creates the PR, reads its checks, sends the SHA-guarded merge request and reads deployment workflow results. The host refreshes the token during long runs.

Worker files: /www/backup/app-updates/code-editor/<id>.json and transient .input, tree-<id>, runner-<id>. The input is removed after completion. Candidate commands use argv/timeouts and never return raw candidate output or source. Job checks cap at 15 minutes, PR checks at 45 minutes and deployment at 30 minutes. Old inactive receipts and editor branches may be retained for incident evidence; do not remove active worker locks, worktrees or containers. Unknown results need comparison with PR/head/main/deployment before resuming. The existing production rollback remains authoritative.

PHP lint remains conditional in the app; the host test runner installs PHP and jq for repository checks. This is not physical-phone acceptance or full language debugging.

Before replacing an existing app, deploy runs code-editor-baseline-migrate.js inside the old container. It records v1 draft ancestor hashes from that exact old image; normal newer releases reconcile untouched files and stop conflicting edits. Migration refuses active workspace locks instead of racing user writes.

The per-file Use deployed file action confirms replacement, backs up the saved draft, updates its ancestor hash and reloads current source for conflict recovery. Copy unsaved content first, then reapply the desired edit and save.

Host candidate checks use bounded executable tmpfs scratch (512 MiB workspace, 128 MiB temporary files) with a 1 GiB memory ceiling. The repository fixtures create executable mock commands; the container still has no network, no credentials/socket, no capabilities and a read-only base image. Preserve at most 256 KiB of private check output for failure diagnosis. This is test tooling; it does not build an Android APK.

The publisher checks App permissions before building or pushing. If GitHub rejects the token scope, approve the requested repository permissions for the installed GitHub App and retry. HTTP 401/403 during publication produces a stopped receipt. Reconcile network timeouts during PR creation or merge against GitHub before retrying.

## Merge ownership

Editor publication branches use editor/<24-hex-id>. The global Fast-CI auto-merge workflow skips those branches: the editor host worker alone waits for all discovered PR workflows and required CI jobs on the submitted SHA, checks main/head again and merges. This prevents the general Fast-CI-only auto-merger from racing the editor's stricter checks. A failed/skipped check must not be treated as passing.

## Xem trước riêng

Tính năng mặc định tắt và chỉ mở cho admin có `layout.code` và `capacity.write` trong danh sách host. Bấm **Xem trước trực tiếp**, chờ trạng thái sẵn sàng rồi chọn **Mở bản xem trước**. Khi lưu, CSS, EJS và JavaScript trình duyệt cập nhật theo lô. Thay đổi JavaScript phía server khởi động lại tiến trình Node.js bên trong container xem trước. Dữ liệu MongoDB, Redis, uploads và cấu hình trong phiên là dữ liệu thử riêng. Ứng dụng preview dùng luồng thiết lập riêng nếu cần tạo tài khoản thử.

Chỉ dùng HTTPS trên origin đã cấu hình. Vé dùng một lần đi trong form POST từ Admin, còn cookie phiên chỉ thuộc host xem trước. Logout Admin, dừng phiên hoặc hết hạn thu hồi quyền xem. Mỗi host nhận một phiên thử tối đa 30 phút. Khi Docker không thể đồng bộ một revision, thông báo cho phép thử lại từ bản đã lưu.

Hỗ trợ các đường dẫn mã runtime và tài nguyên được liệt kê trong `services/codeEditorPreview.js`. Manifest dependency, cấu hình host, bundle cần build và workflow tiếp tục theo quy trình phát hành. Sau một lần **Áp dụng Docker**, host kiểm SHA runtime đang phục vụ, SHA cha Git và digest nguồn của ảnh do Code Editor dựng. Phiên render bản nháp đầy đủ trên gốc Git đã xác minh. Nếu bất kỳ giá trị nào đổi, mở lại phiên sau khi đồng bộ mã nguồn. Đối chiếu SHA và revision trong hộp **Áp dụng Docker**. Revision thay đổi trong lúc xác nhận vẫn bị cổng phát hành từ chối.

Tắt theo hướng dẫn Deployment và Operations nếu cần đóng toàn bộ tính năng. Quy trình hoàn tác phát hành công khai dùng lịch sử và biên nhận phát hành hiện có.

## Reviewing search results

Search uses saved draft revisions. Each match points to its exact range in that revision. Admin pages cover up to 1,000 matches per response. Delegated results retain the 100-match limit. Counts are per page. Refine an incomplete query and repeat the review if a revision changed. Binary and oversized files are counted separately.

Kết quả tìm kiếm dùng bản nháp đã lưu. Số liệu tính theo từng trang. Khi thấy thông báo chưa đủ kết quả, thu hẹp phạm vi rồi kiểm tra lại. Nếu phiên bản thay đổi, tìm lại trước khi ghi. Kiểm tra cả số tệp đã bỏ qua.

## Batch recovery

Workspace search, downloads, history, ZIP, tool snapshots, live preview and publication use the same per-owner barrier. The replacement preview stores immutable before and after images, source and permission scope, file ranges and hashes under `CODE_EDITOR_ROOT/.workspace/<owner>/operations/`. These private files stay outside the editable tree. A preview expires after 15 minutes. A receipt expires 24 hours after apply. Expired images are reclaimed at the next preview or when the draft is explicitly cleared. The normal history keeps its own ten versions. Delegated workspaces have a separate 512 MiB allowance for retained batch images. Check available space for both images and temporary installation copies.

An ordinary directory named `.lock` serializes existing writes. A regular file named `.lock` is a durable batch journal. The next workspace access obtains an exclusive barrier and restores all pre-images when no matching receipt exists. If the receipt is present, recovery keeps the installed version. A recovery error locks only that workspace. Prevent further edits, take an offline backup of the workspace and its matching private state, repair storage and retry on the same compatible version. Preserve the journal and images until reconciliation. Never downgrade while a journal is outstanding.

Khi lỗi phục hồi, dừng sửa vùng nháp gặp sự cố. Sao lưu cùng lúc thư mục người dùng và thư mục riêng tương ứng trong `.workspace`. Kiểm tra dung lượng và quyền ghi, rồi truy cập lại bằng bản tương thích để phục hồi. Giữ nguyên nhật ký và các bản sao. Chỉ quay lui sau khi hoàn tất đối soát.

## Private session backups

The editor saves recovery data after an idle pause. Access requires the same verified Admin device, account, current source and editor permission. Restoring or changing a recovery copy requires recent authentication. Each browser must present the latest recovery revision. A newer session takes precedence over a stale save. After seven days without confirmation a recovery copy expires. Expired files are reclaimed during later writes. Clearing a workspace also removes its private session copies.

Recovery data lives separately under `CODE_EDITOR_ROOT/.workspace/<owner>/sessions`. Keep it private with the workspace backup. It is excluded from search, ZIP export, terminal snapshots, previews, GitHub submissions and Docker releases. Browser storage does not hold raw backup text. A restored tab keeps its original revision for save conflict detection.

Bản dự phòng riêng hết hạn sau 7 ngày kể từ lần xác nhận cuối. Chỉ bản nháp đã lưu mới đi vào ZIP, GitHub và Docker. Xóa toàn bộ vùng nháp sẽ xóa các bản khôi phục của người dùng. Kiểm tra và tải phần cần giữ trước khi xóa.

## Reviewing a selection and a branch

**Nhánh nháp** giữ bản sao riêng của tệp đã lưu. Kiểm tra nhánh hiện tại trước khi tạo mốc, chạy công cụ hoặc phát hành. Mặc định gửi mọi thay đổi đã lưu. Khi bỏ chọn một tệp, kiểm tra và Push GitHub chỉ dùng các tệp đã duyệt. Không được tách hai đầu của một lần đổi tên. Sau khi merge, đồng bộ lại với nguồn rồi xem những tệp còn chờ. Nếu nguồn, đích hoặc phiên bản đổi trong lúc duyệt, tải lại danh sách và duyệt lại. Áp dụng Docker yêu cầu chọn và duyệt lại toàn bộ.

A saved branch is a private fork under `CODE_EDITOR_ROOT/.branches/<owner>/<id>/files`, with its own draft and sibling `.workspace`. Switch after saving pending work. The repository target still comes from the verified GitHub App installation. A local branch name never overrides the production repository or its main branch. Git Blame reads the source at its verified revision. The Monaco comparison supports reviewing individual merge sections.

A selection is bound to the source, workspace, base, runtime and submitted files. The server rebuilds the candidate using the selected changes over the source base. Deselected changes stay private and pending. A rename requires both paths. **Apply with Docker** accepts a full review only. If partial publication is disabled, review the full batch again before confirming. Do not infer success from a closed dialog. Check the receipt and the new source SHA.

## Retention and diagnostics

| Data | Available for | Operator action |
| --- | --- | --- |
| Private session and deleted files | 7 days | Review the device backup or restore to an unused path. |
| Named checkpoint | 30 days | Compare every change including deletions, then apply as one reversible batch. Delete unused checkpoints to release space. |
| File history | Last 10 retained versions | Compare versions or load one into a tab for review. |
| Batch review and applied receipt | 15 minutes and 24 hours respectively | Review, apply, then query status after a disconnect. Undo stops if a later edit would be overwritten. |
| Checked text copies | 7 days where available | Compare the checked version to the current draft. Open the original CI run if logs are truncated. |
| AI review or suggestion | 10 minutes | Review before sending and again before applying. The provider controls retention of data it received. |
| Invited room | Up to 30 minutes in one server process | Freeze after sync, then explicitly copy into personal drafts. Save checkpoints before a restart. |

Expired data becomes unavailable at expiry. Physical cleanup of private files can occur on subsequent writes. ZIP export includes the source tree only. Protect backups of private storage separately. The process settings and rollback procedure are in [Deployment](../DEPLOYMENT.md).

Project IntelliSense analyzes saved JS, JSX, TS and TSX files on demand. Each worker is limited to 600 files, 3 MiB of source, 15 seconds and a 256 MiB old-generation heap. Up to two can run per process. Partial analysis or unsupported path resolution prevents automatic cross-file rename. The worker never loads custom project plugins. Search accepts RE2 and whole words. Separate exclusion patterns with commas. Use `*` within a path segment, `**` for nested paths and `?` for one character. Replacement text is literal.

Preview beside code uses a separate origin and one-use POST ticket. The phone, tablet and desktop frames are 390×844, 768×1024 and 1280×800 CSS pixels. The preview gateway hosts the frame. Admin retains its framing policy. Verify the displayed revision and pending files after each save. Browser assets and templates reload. Server changes can restart the preview process. Closing Admin attempts to revoke this tab’s grants. Explicitly stop preview when finished.

## Editor operations

Dùng quy trình triển khai hiện có để cập nhật cùng phiên bản ứng dụng Node 22 có `node:sqlite`, tài nguyên trình duyệt, bộ cập nhật, trình xử lý phát hành, công cụ Git và gateway xem trước. Cài từ lockfile để có TypeScript, diff và Yjs, rồi dựng lại tài nguyên Code Editor. Kiểm tra cả máy chính và máy dự phòng trước khi chuyển lưu lượng. Không cần tạo khóa, mở cổng hoặc cấp thêm quyền GitHub cho tính năng soạn thảo. Khi dùng xem trước, cập nhật gateway đang phục vụ theo mục [Code Editor live preview](../DEPLOYMENT.md#code-editor-live-preview).

Giữ `CODE_EDITOR_ROOT` trên volume riêng chỉ ghi tại máy chính. Thư mục tài khoản, `.workspace` và `.branches` cần cùng hệ thống tệp cục bộ hỗ trợ khóa SQLite, liên kết cứng, đổi tên nguyên tử và đồng bộ dữ liệu xuống đĩa. Sao lưu cả ba cùng thời điểm khi đã dừng ghi. Đặt quyền đọc tương đương mã nguồn riêng. Không đưa dữ liệu này vào web root hoặc Git. Dành chỗ cho mỗi nhánh nháp, các mốc khôi phục, hai phiên bản của từng lô và tệp tạm. Kiểm tra dung lượng trước khi tạo bản sao lớn. Xem [thời hạn và phục hồi](#batch-recovery).

Các biến dưới đây tùy chọn. Đặt trên tiến trình ứng dụng, hoặc truyền rõ vào dịch vụ qua tệp Compose bổ sung của máy chủ rồi tạo lại container. Đặt giá trị `off` để giới hạn từng chức năng.

| Biến | Tác dụng khi tắt |
| --- | --- |
| `CODE_EDITOR_ADVANCED_SEARCH` | Giữ tìm văn bản cơ bản, từ chối biểu thức, nguyên từ và bộ lọc nâng cao. |
| `CODE_EDITOR_TRASH` | Ngăn xóa tệp mới, giữ khôi phục tệp còn hạn. |
| `CODE_EDITOR_PARTIAL_PUBLISH` | Ngăn gửi một phần. Muốn gửi tất cả phải quay lại duyệt trọn lô. |
| `CODE_EDITOR_CHECKPOINTS` | Ngăn tạo mốc mới, vẫn đọc và phục hồi mốc còn hạn. |
| `CODE_EDITOR_COLLABORATION` | Ngăn tạo phòng thử nghiệm mới. Khởi động lại kết thúc các phòng đang mở. |

Mỗi tiến trình phục vụ phòng cộng tác có trạng thái riêng trong bộ nhớ. Chỉ thử trên một tiến trình khi hai người cùng kết nối tới đó. Báo người dùng khóa phòng và lưu bản cần giữ trước khi triển khai. Cấp quyền AI riêng trong từng hồ sơ, mặc định tắt. Đọc [hướng dẫn AI](ADMIN_AI_ASSISTANT_V2.md) trước khi cho phép gửi mã.

Nếu có lỗi ghi hoặc nhận sai phiên bản, dừng thao tác trên vùng bị ảnh hưởng và sao lưu cả nhật ký. Giữ bản tương thích để khôi phục giao dịch và đối soát biên nhận với nội dung trước khi quay lui. Chỉ chuyển sang bản cũ sau khi không còn giao dịch dở, đã giữ các nháp trên nhánh riêng và đã kết thúc các phiên xem trước. Bản cũ không đọc được mốc, phiên và nhánh mới. Xác minh lại SHA, health, readiness, quyền và nháp của tài khoản thử.
