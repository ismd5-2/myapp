## Trung tâm tác vụ

Hệ thống → Tác vụ & lịch chạy dùng một mục Trung tâm tác vụ cho danh sách chung, hàng đợi CoreJob, lượt GitHub và sự kiện hệ thống. Đường dẫn cũ `/admin?tab=core&coreTab=jobs` mở Hàng đợi hệ thống và giữ bộ lọc. Tài khoản có `jobs.read` vẫn vào được hàng đợi và sự kiện.

## API consolidation — 1.67.0

API Monitoring moved from System/Monitoring into Advanced/API & integrations and embeds the previous API management view. The api metadata entry is a compatibility alias, excluded from visible menus; coreTab=api opens the management tab of the unified screen. The inventory retains38identifiers for compatibility,37visible entries; System15tools, Advanced20visible tools (21identifiers including the alias). Six groups in each area remain. No key-management backend permission is bypassed.

Historical1.66 baseline, reconciled on 2026-11-01 against main `c3ec320d3f786039d85a4320a86bc2baa88f7efc`. Retains API1–4, API Monitor, CC1–4, EP1–3 and the storage action menu fix. API Monitor joins System monitoring; Cache retains its new metrics panel and HTTP error management remains under Website.

## Grouped Admin navigation — 1.66.0, 2026-11-01

System now groups monitoring/incidents, logs, tasks/schedules, email, releases and backups. Advanced System groups infrastructure/defense, database, data/storage, integrations, module maintenance and development. Permissions appears under Users; the existing PWA/TWA settings appear under Website. Feature URLs, grants, API and editor semantics remain unchanged. Context help retains existing direct links. Navigation uses a desktop sidebar and a mobile drawer, with an Advanced tools catalog as default instead of opening the source editor. Only the selected Advanced renderer dependencies load. See [ADMIN_GROUPED_NAVIGATION.md](ADMIN_GROUPED_NAVIGATION.md); exact-head CI and production evidence belong to the release PR. No Full CI requested.

The registry in `public/js/admin-navigation.js` is the navigation inventory: 38 unique feature IDs, six System groups (16 pages), six Advanced groups (20 pages), Permissions in Users and PWA/TWA in Website. Existing System/Core renderer registries remain compatibility adapters for historic direct links and contextual guides. They no longer determine visible navigation placement.

Monitoring: health, capacity, operations, tracing, incidents, apiMonitor. Logs: logs, audit. Tasks: tasks, jobs, cron. Email: emails, outbox. Releases: updates, release-smoke. Recovery: backups.

Infrastructure: docker, loadbalancer, ssh, defense. Database: database, explorer, migrations. Data: storage, retention, transfer, trash. Integrations: api, webhooks, credentials. Maintenance: modules, features, cache, repair. Development: codeEditor, assistant.

Grouping preserves independent queue/task/Cron engines, operational versus audit records, database workbench permissions, sensitive data masking and provider credentials. Navigation does not grant access. SSH stays full-Admin only and AI keeps its existing Admin role gate. Only Table-record editors use modals. Native Android and Leader Scanner source are outside scope.

Verification: actual application Chromium entry/navigation across vi/en, light/dark and 320/390/1280; mobile drawer open/close and overlay cleanup; moved primary selection; default catalog; existing deep links; delegated grants; lifecycle regressions. Fast/static/hygiene and all triggered exact-head workflows precede merge. Health/readiness/runtime identity and production browser follow deploy. No Full CI dispatch.
