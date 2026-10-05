# Module Registry / Dependency Health

Module Registry là lớp quan sát runtime chung của QuangIT. Registry không tự restart, enable/disable hay repair module; nhiệm vụ của nó là trả lời nhanh module nào đang hoạt động, module nào bị tắt, module nào degraded và dependency nào gây ra vấn đề.

## Trạng thái

- `healthy`: module đang hoạt động và các dependency của nó đều healthy.
- `disabled`: module tùy chọn được tắt có chủ đích, ví dụ Analytics hoặc Security Defense.
- `degraded`: module hoặc dependency của nó có vấn đề cần kiểm tra.

Nếu một module đang healthy nhưng dependency chuyển sang disabled/degraded, Registry tự đánh dấu module phụ thuộc là degraded với reason dạng `dependency:<id>:<status>`.

## Core modules

Registry hiện theo dõi:

- MongoDB
- Core Cache
- Config
- Permission Engine
- Event Bus
- Job Queue
- Migration Manager
- Feature Flags
- Incident Center
- Storage / Media
- Data Retention
- System Tasks
- Cron Scheduler
- Realtime
- Analytics
- Email
- Notifications
- Security Defense
- Addon Runtime

Các module quan trọng như Database, Config, Permissions, Migrations và Storage có cờ `critical`. Core Platform cảnh báo riêng khi một module critical bị degraded.

## Addons

Mọi addon đã cài cũng xuất hiện trong registry với:

- ID và version.
- Enabled/disabled.
- `manifest.core` và kết quả tương thích với core hiện tại.
- Native/homepage/permission metadata.
- `lastError` gần nhất.
- Dependency tới Addon Runtime.

Một addon lỗi không làm các addon khỏe khác chuyển đỏ. Lỗi được giữ ở đúng addon gây ra vấn đề.

## Admin

Endpoint:

- `GET /api/admin/core/modules`
- `GET /api/admin/core/modules?force=1` để bỏ cache 5 giây và kiểm tra lại ngay.

Permission:

- `modules.read`

Core Platform → Modules dùng Metronic table/card, hiển thị tổng module, Healthy, Degraded, Disabled, dependency/dependent graph và lý do health.

## Tách trách nhiệm

Module Registry chỉ quan sát. Các thao tác sửa lỗi như rebuild index, cleanup orphan, repair config, restart/reload runtime sẽ nằm trong Repair Tools để tránh health check tự tạo side effect.
