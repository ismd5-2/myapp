# Nghiệm thu điều hướng N1–N8 — 16/10/2026

## Phạm vi

Chủ repository yêu cầu nghiệm thu toàn bộ N1–N8, sau đó bàn ứng dụng Android thực thụ thay cho hướng PWA. Báo cáo này nghiệm thu điều hướng **web**: backend fragment, frontend router, Admin/Mobile web, Public/Profile, addons, lỗi, lifecycle, rollout và rollback. Kiểm thử Chrome trên Linux với viewport mobile không được gọi là Android thật.

Android native là sản phẩm tiếp theo, cần mã nguồn UI Android, hợp đồng API/xác thực mobile, bản build ký và nghiệm thu thiết bị riêng. Package Bubblewrap/TWA hiện tại không phải bằng chứng đã có UI native. Nghiệm thu PWA/TWA trên thiết bị thật trước đây vẫn **chưa thực hiện**, được ghi riêng; không đổi thành PASS để đóng phạm vi web.

## Mã nguồn và môi trường

- Source kiểm thử: `92e70a38394b8a4fbd970f389a9003744b3e122c`.
- N8 gốc: PR #57, merge `2c7a2b8847100adebe2e857a3b6a74f11b4e0686`; N1–N7: PR #50–#56.
- VPS2 offline; dùng worktree riêng và MongoDB dùng một lần trên VPS1. Không mount database/volume ghi production, không tạo tài khoản QA production.
- Mongo test giới hạn 384 MiB/0.5 CPU; Node/Chromium 640 MiB/1 CPU, chạy tuần tự. Image QA riêng bổ sung Bash/Git; không thay image/container production.
- Không chạy Full CI. Bằng chứng cũ trong `navigation-n8/` là snapshot có ngày/SHA riêng, không được đổi nhãn thành kết quả mới.
- Các thay đổi của PR nghiệm thu chỉ là tài liệu/bằng chứng; không thay router, vendor Metronic, nghiệp vụ tiền hay tự cập nhật addon đang cài.

## Kết quả

**53/53 kiểm thử liên quan PASS, 0 FAIL / 0 SKIP**: 42 unit, 2 HTTP/integration, 9 browser (gồm subtest N7). [Tổng kết máy đọc được](navigation-final-20261016/summary.json), [unit](navigation-final-20261016/units.tap), [HTTP](navigation-final-20261016/http.tap), [browser](navigation-final-20261016/browser.tap). Không chạy Full CI.

Inventory mới: **428 đăng ký route lõi / 34 source files / 46 manifest addon mẫu**; đây là kiểm kê code, không phải browser certification từng endpoint. [Snapshot](navigation-final-20261016/routes-current.json). N7 đạt **64/64 cặp: 12 AJAX, 52 native**. [Ma trận](navigation-final-20261016/staging/matrix.json).

N8 đạt **120 lượt**: delta node/handler sau GC **0/0** ở cả ba cấu hình; heap tăng 96,048 / 96,420 / 100,356 byte, trong budget. [Mẫu đo](navigation-final-20261016/staging/soak.json). Diễn tập core **92e70a3 → b28b2ea → 92e70a3** PASS: cùng phiên, user/marker và ba route xác thực được giữ trên cả ba chặng. [Rollback mới](navigation-final-20261016/rollback.json).

Ảnh đã rà: [320px profile dark](navigation-final-20261016/staging/320-en-dark-profile.png), [390px addon](navigation-final-20261016/staging/390-vi-addon.png), [390px slow loader](navigation-final-20261016/staging/390-vi-slow.png). Không tràn ngang; loader giữ header/footer và có Chờ thêm/Tải lại.

| Phần | Phạm vi nghiệm thu |
| --- | --- |
| N1 | Inventory đăng ký route hiện tại, phân biệt trang/API/resource và addon mẫu/đã cài |
| N2 | Phiên thật trên DB test, fragment/full document, scope/layout/title, permission và native/API |
| N3 | Back/Forward, query/hash, focus/scroll/title, request race/cancel, nonce/CSP, cleanup |
| N4 | Admin/user, 320/390/1280, vi/en, light/dark, footer 4/5 tab, draft guard/quyền |
| N5 | Public/Profile, addon Personal Profile cài trên DB test, owner/SEO/native boundaries |
| N6 | Addon ZIP độc lập, link động, mount/unmount, socket/timer cleanup, disable/quyền |
| N7 | 64 cặp shell/scope, lỗi mạng/redirect/spoof, Wait/Reload và service worker/offline |
| N8 | 120 lượt chuyển trang, handler/DOM/socket/heap budgets, rollback gates, canary đúng SHA |

## Rollout và chốt an toàn

Lần deploy `92e70a3` trước nghiệm thu có CI [38732762091](https://github.com/isbase64/myapp/actions/runs/38732762091) PASS nhưng [Deploy 38732802881](https://github.com/isbase64/myapp/actions/runs/38732802881) FAIL vì `No space left on device` ở Docker build/chown. Checkout quay về `b28b2ea`, health/ready healthy. Không gọi CI PASS là deploy PASS.

Chỉ phát hành qua pipeline hiện có sau kiểm thử; không reset checkout production bằng tay, không chạy build song song với test nặng, không xóa volume/dữ liệu để lấy dung lượng. Sau phát hành phải kiểm exact runtime SHA, health/ready, bốn asset hashes, guest guards và 12 cấu hình browser. Kết quả phát hành cuối sẽ được ghi riêng theo SHA.

Rollback ứng dụng qua revert/fix PR có CI và deploy SHA main mới. Không dispatch SHA cũ để vượt gate main. Bài migration rollback kiểm chặn schema mới/drift/failed history. Bằng chứng drill core current → N2 → current trước đây được giữ tại [rollback.json](navigation-n8/rollback.json); nó không phải diễn tập gây lỗi production.

## Ngoại lệ và giới hạn được giữ

- AJAX chỉ khi origin, scope, shell và contract v1 tương thích. Khác shell/CSP, standalone, auth/OAuth, API, file, external link vẫn native theo thiết kế; không phải lỗi cần ép thành AJAX.
- Personal Profile đang cài production là package cũ; trang chủ dùng native, chưa có adapter standalone mẫu mới. Không tự sửa package bất biến. Theme của trang chủ cũ được quan sát, không chứng nhận dark mode chỉ vì cấu hình browser là dark.
- Canary production là khách/GET; không chứng nhận socket production của phiên đăng nhập hoặc giao dịch tiền thật. Kiểm phiên/quyền/lifecycle dùng môi trường cô lập.
- Không tự replay OAuth/provider/thanh toán thật, không cam kết mọi addon bên thứ ba hết rò tài nguyên.
- PWA/TWA trên Android thật và ứng dụng Android native chưa được chứng nhận. Chuyển sang lộ trình Android riêng theo định hướng mới; không gọi chuyển trang web native là UI Android native.

## Tính toàn vẹn bằng chứng browser

Lượt browser đầu bị loại khỏi chứng nhận: công cụ chẩn đoán kết nối với viewport mặc định, và namespace QA không có mạng ngoài làm networkidle chờ font. Toàn bộ nhóm browser được chạy lại nguyên bản bằng browser/Mongo mới, có outbound network và không publish cổng; không kết nối chẩn đoán trong lượt mới. Ảnh, ma trận và soak mới nằm trong `navigation-final-20261016/staging/`. Assertion và timeout không bị nới để lấy PASS. Unit/HTTP trước đó dùng loopback và không bị ảnh hưởng; chúng không được cộng lại thành kết quả mới.

## Bàn giao Android riêng

[Issue #81 — Android native và nghiệm thu thiết bị](https://github.com/isbase64/myapp/issues/81) giữ các quyết định MVP/API/UI/ký phát hành và điều kiện nghiệm thu thiết bị. N8/Epic #40 được chốt theo phạm vi web; gate thiết bị cũ được ghi rõ là chưa thực hiện trong #81, không đánh dấu PASS. Đây là tách phạm vi theo hướng Android thực thụ của chủ repository, không phải đã xây/chứng nhận app native.

## Snapshot production trước PR nghiệm thu

HTTPS health/ready/SHA và bốn asset hashes PASS trên runtime `b28b2ea620458d7eb05d7ad197c760084ca8846a`; [HTTP probe](navigation-final-20261016/production-before.json). Browser khách **12/12 cấu hình PASS** ở 320/390/1280 × vi/en × light/dark, 0 JS/CSP errors; [snapshot](navigation-final-20261016/production-browser-before.json). Theme của homepage package cũ chỉ được ghi là quan sát; không chứng nhận dark nếu HTML vẫn light. Checkout test `92e70a3` và runtime `b28b2ea` không khác bốn asset điều hướng. CI/merge/deploy và probe sau phát hành cuối được ghi theo SHA ở PR nghiệm thu, không đổi nhãn snapshot này.
