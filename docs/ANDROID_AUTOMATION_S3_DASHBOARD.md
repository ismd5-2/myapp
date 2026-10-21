# Android Automation S3 — Script Manager

Admin → Android Agent → Kịch bản tự động hóa / Automation Scripts. Built on merged S2 (#139) and Agent 0.6.2 (#140). No APK changes in S3. The reported first-attempt ADB connection failure is deferred at the owner's request until a later APK stage.

## Sử dụng

1. Cấp android.read để xem; android.write để kiểm tra, lưu, bật/tắt và chạy. Các thay đổi cần xác thực gần đây, CSRF và kiểm quyền phía máy chủ.
2. Tạo kịch bản hoặc import tệp JSON/YAML/JS tối đa 128 KiB. Chọn đúng định dạng rồi Kiểm tra. JSON/YAML dùng workflow formatVersion 1. JavaScript chạy bằng QuickJS trên server, không thực thi trong trình duyệt. Tệp .js dùng dòng `// @automation {"formatVersion":1,"id":"my_script","title":"My script","scopes":["ui.read"]}` rồi mã `api.command("ui.inspect");` ở dòng sau. Static export-default JSON cũ vẫn tương thích.
3. Lưu tạo revision mới và tắt kịch bản. ID không đổi khi sửa. Xem phiên bản mở revision cũ trong editor; Lưu phục hồi nội dung thành revision mới, không ghi đè lịch sử. Lưu cạnh tranh trả xung đột; giữ nội dung editor để đối chiếu trước khi mở lại bản mới nhất. Server giữ 20 revision gần nhất.
4. Bật kịch bản, chọn thiết bị trực tuyến, xác nhận Chạy thử. Hủy không gửi lệnh. Trong lúc xác thực/xác nhận/chạy, khóa editor và thao tác liên quan để không chạy nhầm script/revision/device. Thiết bị cần Agent đang Sẵn sàng và Phiên Dashboard bật; không chiếm controller của phiên khác.
5. Kết quả chỉ ở trang hiện tại, không lưu localStorage/sessionStorage. Lịch sử chỉ có metadata đã che nội dung và chỉ thuộc tài khoản + phiên đăng nhập hiện tại. Danh sách và lịch sử tải 10 dòng/lô ở ngưỡng 80%, có retry/cleanup. Socket.IO cập nhật catalog/lịch sử/kết nối; không polling.
6. Nếu kết quả chưa xác định hoặc mất phản hồi: kiểm tra lịch sử và điện thoại trước khi chạy lại; không tự retry thao tác. S2 giữ lease khi kết quả chưa chắc chắn. Tắt kịch bản ngăn chạy mới; dừng các bước tiếp theo theo live checks, không hoàn tác thao tác đã thực hiện.
7. Xuất tệp lấy revision đã lưu. Muốn xuất nội dung sửa hoặc revision cũ đã mở, lưu trước. Giới hạn S2: 60 bước, tổng chờ 30s, wall 120s, CPU QuickJS 2s không tính chờ thiết bị, WASM tối đa 16 MiB.

## Usage

Read requires android.read; validation and mutation require android.write. Import JSON, limited YAML or metadata-header JavaScript up to 128 KiB. Validate before saving. Saving creates a disabled revision; enable explicitly, select an online device and confirm Run. The editor and related actions stay locked during authentication/confirmation/execution. Cancel sends no mutation. Concurrent revisions fail CAS without clearing edits. Preview an old revision, then Save to restore as a new disabled revision; enable again. The server retains the most recent 20 revisions.

JavaScript runs only in server QuickJS. It uses the same validated Android command bridge, grants, live session checks and limits as S2. Export returns the saved revision. Results remain transient; metadata history is actor AND login-session scoped, without UI text or arbitrary outputs. Both tables use server pagination at 10 rows/page and 80% infinite scrolling. Shared Socket.IO invalidation contains no script/output/run identifiers; HTTP resync still enforces live grants and session privacy. Reconnect resyncs once; listeners and pagers are removed on exit.

Unknown outcomes are never automatically retried. Inspect history and the phone before another run; uncertain leases are preserved. Turning a script off prevents new runs and subsequent steps through S2 live checks, but does not reverse completed device actions. A connected Agent with UI control Ready and Dashboard On is required. Do not take another session's controller.

## Verification and boundaries

Targeted unit, disposable Mongo HTTP/auth/Socket.IO acceptance and real Chromium Admin tests cover import/validation, save/CAS, enable cancellation, run cancellation, QuickJS execution through an Android protocol fixture, historical restore, pagination with equal timestamps/concurrent insertion, unknown outcome/no replay, redacted session history, reader grants and vi/en responsive layouts. Exact-head Fast CI and the Android Automation workflow, then main CI/deploy/runtime health/readiness, are release gates. Record final results in the release PR.

S2 physical read-only acceptance on SM-A576B passed with Agent 0.6.2, run e9405326-2320-49f5-ad94-8be075f1351f (two inspect + sleep, 3 steps). Browser fixture acceptance does not certify physical taps/input or OEM startup. No Full CI. S4 Visual Workflow Builder, S5 Scheduler/Webhooks, S6 packages and S7 offline/multi-device orchestration remain separate.
