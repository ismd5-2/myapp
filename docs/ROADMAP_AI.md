# ROADMAP_AI — Hệ sinh thái AI Local cho ismd5

> Repository: isbase64/myapp  
> Ngày lập: 2026-10-20 (Asia/Bangkok)  
> Trạng thái: **PLANNED / CHƯA TRIỂN KHAI**  
> Phạm vi: KẾ HOẠCH, không phải chứng nhận đã cài đặt/kiểm thử/deploy  
> Phân kỳ: **AI0 → AI8**, triển khai theo yêu cầu riêng của chủ repository. Không tự khởi động phase kế tiếp.

## 0. Mục tiêu và nguyên tắc quyết định

### Mục tiêu sản phẩm

1. **AI Developer:** trợ lý cho GitHub Issue → phân tích mã → đề xuất patch → kiểm thử → PR, với quyền tối thiểu và duyệt trước hành động nguy hiểm. Tự động hóa DevOps chỉ trên sandbox/allowlist, **không cấp agent quyền root VPS production**.
2. **AI Services:** một nền tảng AI self-hosted có API dùng chung cho website, Android và addon: chat tiếng Việt, xử lý tài liệu/RAG, OCR, ASR, dịch, phụ đề/lồng tiếng, TTS; hình ảnh/video nâng cao khi có phần cứng thích hợp.
3. **AI Management:** quản trị model/provider, tài nguyên, job, logs an toàn, quyền, cấu hình, health, rollback và usage từ Admin Dashboard.
4. **Local-first, modular:** chạy CPU được cho tác vụ phù hợp; tách model runtime khỏi backend Node.js. Provider cloud chỉ là lựa chọn mở rộng được **chủ hệ thống bật rõ ràng**, không mặc định gửi dữ liệu ra ngoài.
5. **Không làm lại chức năng hiện có:** ưu tiên kế thừa core/addon/CI trước khi thêm thư viện hoặc microservice.

### Quy tắc bất biến

- **Bản roadmap này không cho phép tự triển khai.** Chỉ bắt đầu AI0/AI# sau yêu cầu triển khai rõ ràng. Không tự tạo hàng loạt Issue, bật dịch vụ, tải model, sửa VPS, merge hoặc deploy chỉ dựa trên tài liệu.
- Theo **docs/CI_POLICY.md**: thay đổi mã phải có targeted tests + Fast CI PASS trên đúng head; Full CI **chỉ khi chủ repository yêu cầu rõ**. Không coi skipped/queued/mocked là PASS. Production phải xác nhận merged SHA, /health, /ready, provider smoke và rollback.
- Metronic 8.2.1, vi/en i18n cấu hình động; tuân thủ **docs/FRONTEND_I18N.md**, **docs/UI_CONVENTIONS.md**, **docs/ADMIN_GUIDE_POLICY.md**. Bảng mới dùng server-side pagination + infinite scroll 80% và cleanup lifecycle; virtualize có chọn lọc.
- Tên sản phẩm/ứng dụng lấy từ server config; **không viết cứng QuangIT/QUANGIT/Quangit** vào tính năng mới.
- Tôn trọng API key, session, permission, CSRF, audit, owner isolation, rate/network protection của core. Giới hạn kích thước/concurrency/disk/time là **giới hạn an toàn kỹ thuật**, không tự áp quota thương mại theo user.
- Không chạy mã AI sinh ra trên host production. Prompt/model output, trích xuất web/tài liệu và kết quả công cụ đều là dữ liệu **không đáng tin**.
- Không công khai cổng model server, TTS, Redis, Mongo hoặc Docker socket; không ghi token/prompt chứa PII vào log. Giữ secrets ở kho có cơ chế hiện hữu, không commit .env/credentials.
- **R8/HA còn PAUSED** và VPS3 từng mất dữ liệu; không mặc định coi hạ tầng đa VPS/HA đã sẵn sàng.

## 1. Baseline từ repository — bắt buộc kiểm tra lại trước khi triển khai

| Thành phần đang có | Nguồn tham chiếu | Cách dùng lại / ranh giới |
| --- | --- | --- |
| Admin AI Assistant (chat, proposal, operation preview, hồ sơ phát triển, patch giới hạn) | [ADMIN_AI_ASSISTANT.md](ADMIN_AI_ASSISTANT.md) | Mở rộng qua adapter/provider và gate; **không** tạo trợ lý admin thứ hai. Phải xác minh runtime hiện tại thay vì lấy trạng thái tài liệu làm live evidence. |
| AI Voice Studio, Kokoro-Vietnamese, API và async jobs | [TTS_VPS1.md](TTS_VPS1.md), [TTS_ASYNC_JOBS.md](TTS_ASYNC_JOBS.md) | Giữ dữ liệu/checkpoint/owner mapping/endpoint đang dùng. **Theo runbook mới nhất TTS đã được chuyển sang VPS1**; tài liệu VPS2 là topology cũ, không tự di chuyển lại. |
| API Keys / addon external API | [API_MANAGEMENT.md](API_MANAGEMENT.md), [ADDON_EXTERNAL_API.md](ADDON_EXTERNAL_API.md) | Tái sử dụng cơ chế scope, key, usage, audit, OpenAPI; không phát minh auth song song. |
| Core jobs và addons | [ASYNC_OWNERSHIP.md](ASYNC_OWNERSHIP.md), [ADDONS.md](ADDONS.md) | Đánh giá mô hình task trước khi dùng; **core job queue giới hạn runtime**, không nhét video/ASR kéo dài vào queue ngắn. |
| Docker và host operations | [DOCKER_ADMIN_D1.md](DOCKER_ADMIN_D1.md) đến [DOCKER_ADMIN_D4.md](DOCKER_ADMIN_D4.md) | Không mở thêm hành động host tự do; kiểm tra trạng thái D1–D4/host policy đang triển khai trước mọi tác vụ AI. |
| UI/Admin guide/CI | [ADMIN_GUIDE_POLICY.md](ADMIN_GUIDE_POLICY.md), [CI_POLICY.md](CI_POLICY.md) | Quyền, giải thích vi/en, Fast CI, runtime evidence theo SHA. |

**Thông tin tài nguyên lưu trong tài liệu trước đây (chỉ là baseline lịch sử):**
- VPS1 (hostname interdata.1701093923): production Node.js và provider Kokoro theo TTS_VPS1; tài liệu ghi ~1,8 GiB RAM, rất hạn chế cho model mới.
- VPS2 (hostname quangit): tài liệu Kokoro trước đó ghi **2 vCPU, ~3,7 GiB RAM**, từng còn khoảng 15 GiB disk. Là máy thử nghiệm ưu tiên nhưng **không đủ để đồng thời chạy model lớn và nhiều dịch vụ**.
- VPS3 (quangit3): từng mất dữ liệu; **không** đặt làm dependency cho bất kỳ phase nào trước khi dựng lại và xác thực.

**AI0 phải đo lại** vCPU/RAM/swap/disk/inodes/bandwidth/GPU/CPU instructions, Docker version, các container thực đang chạy, TTS queue, headroom và dữ liệu cần backup. Không dùng số liệu lịch sử làm kết luận cấu hình hiện tại.

## 2. Kiến trúc đích (logic, CHƯA tồn tại)

~~~
Web / Android / Admin / Addons
          |
    Node.js AI Gateway
    - session / API key / scopes
    - owner isolation / technical admission
    - request validation / audit / usage
    - job status / private socket events
          |
    AI Registry + Job Orchestrator
    - model/provider selection & health
    - bounded queue + idempotency + cancellation
    - storage artifact private + TTL
          |
   +------+------+--------+--------------+
   |             |         |             |
LLM worker    Voice worker  Docs worker   GPU worker (optional)
Ollama or     Whisper/ASR   Docling/OCR   ComfyUI/image/video
llama.cpp     Kokoro TTS    RAG/index     ONLY with suitable GPU
   |
AI Developer sandbox (separate trust domain)
GitHub limited token -> worktree -> tests -> PR -> Fast CI gate
~~~

### Định nghĩa ranh giới

- **Control plane** ở Node.js: cấu hình, quyền, model registry, job API, telemetry, routing.
- **Data plane** ở AI workers: xử lý model, artifact, queue; worker không có session admin, credentials production hoặc quyền Docker socket.
- **Developer agent** nằm ngoài đường request người dùng, dùng workspace sandbox không mount source/DB/volume production ghi được. Chỉ xuất patch/PR/reports; deploy dùng pipeline hiện hữu.
- Ưu tiên **một worker mỗi loại và điều phối tuần tự theo tài nguyên** ở giai đoạn đầu. Chỉ scale out sau capacity tests, không giả định VPS2 có đủ RAM.
- Tái sử dụng Socket.IO/private user rooms, lifecycle addon, Mongo metadata và các guard hiện hữu. Nếu queue dài cần durable engine mới, làm **adapter tách biệt** với TTS jobs cũ, có lý do và benchmark trước khi chọn thư viện.

### API contract dự kiến (chỉ là thiết kế; chưa được triển khai)

- Admin: danh sách model/provider, trạng thái worker, cấu hình đã phân quyền; đọc, kiểm tra và thao tác có recent-auth/preview-confirm khi nguy hiểm.
- User/Addons: chat hoặc submit job; get/list job của **chính chủ**, cancel, lấy artifact đã hoàn thành qua endpoint private (no-store); mỗi request có idempotency key phù hợp.
- Job state: queued → running → succeeded / failed / cancelled; interrupted/unknown khi mất worker; resume **chỉ khi provider có checkpoint thật**. Không công bố file trước khi finalize atomic.
- Streaming/chat: authorization trước handshake và trong các bước nhạy cảm; ngắt stream hủy observer, không để rò dữ liệu sang owner khác.
- Không ấn định URL endpoint cuối cùng trước AI0–AI2, tránh xung đột API/route đang tồn tại.

## 3. Danh mục công nghệ theo tier

| Năng lực | Lựa chọn ưu tiên khảo sát | Phương án thay thế / điều kiện |
| --- | --- | --- |
| CPU LLM runtime | llama.cpp hoặc Ollama (OpenAI-compatible adapter nếu phù hợp) | LocalAI khi thật sự cần nhiều backend; pin image/release, không chạy latest mù |
| Chat UI cho developer/admin thử nghiệm | Open WebUI | UI ứng dụng tích hợp bằng Metronic; Open WebUI không thay auth core |
| Model CPU pilot | Qwen3.5 0.8B dạng quantized (thử, không cam kết chất lượng) | 2B hoặc 4B **chỉ nếu benchmark RAM/disk phù hợp**; kích thước trên registry không đồng nghĩa RAM thực |
| Developer agent | OpenCode hoặc Aider trước; chọn **một** adapter chính | OpenHands khi có model/hardware + sandbox đủ mạnh; không khởi chạy trùng 3 agent |
| Coding/reasoning model mạnh | Qwen3.6 35B-A3B quantized hoặc lựa chọn được benchmark tốt hơn | Cần GPU/host riêng; OpenHands hiện khuyến nghị GPU ~24 GiB VRAM cho model này |
| ASR tiếng Việt | whisper.cpp / faster-whisper CPU int8 | Benchmark WER/timestamps, ưu tiên small/base khi máy yếu |
| TTS | Giữ Kokoro/AI Voice Studio hiện hữu | VietVoice-TTS/Piper làm provider plugin nếu license, giọng và độ chính xác tốt hơn |
| Dịch và phụ đề | ffmpeg + ASR + translate model phù hợp + subtitle pipeline | A/V sync, timing, thuật ngữ và chất lượng tiếng Việt cần đo |
| Documents/OCR | Docling + tìm kiếm lexical trước, PaddleOCR khi cần | Vector index (Qdrant/khác) **chỉ khi** benchmark cho thấy cần; tránh thêm DB trên VPS nhỏ |
| Image/video generation | ComfyUI, chọn model sau kiểm license | **DEFER** cho đến khi có GPU, storage và benchmark; CPU-only không là acceptance production |
| Agent/workflow bổ sung | Adapter workflow giới hạn task/tools | Dify/n8n/OpenHands khi license, security và workload được đánh giá |

**License gate:** Không đồng nhất open-source code và open-weight model. Với từng dependency phải lưu upstream URL, version/commit, license của **phần mềm + model weights + dataset/voice nếu liên quan**, điều kiện thương mại/redistribution, SBOM, digest và thông báo attribution. Nếu license chưa rõ thì **BLOCKED**, không đưa vào dịch vụ người dùng.

Nguồn upstream để tra lúc thực thi:
- https://ollama.com/library/qwen3.5
- https://github.com/ggerganov/llama.cpp
- https://github.com/anomalyco/opencode
- https://github.com/OpenHands/docs/blob/main/openhands/usage/llms/local-llms.mdx
- https://github.com/SYSTRAN/faster-whisper
- https://github.com/docling-project/docling
- https://github.com/comfyanonymous/ComfyUI

## 4. Các phase AI0–AI8

**Mỗi phase là một đơn vị công việc độc lập trong tương lai (Issue + branch + PR + runbook + evidence).** Không tạo Issues trong lần lập roadmap này. Status ban đầu của TẤT CẢ là **PLANNED**, không được tự đánh dấu PASS.

### AI0 — Audit, feasibility, threat model, capacity baseline

**Mục tiêu:** Chọn scope đầu tiên và kiểm chứng thực tế trước khi chọn runtime/model.

Công việc:
- Inventory toàn bộ AI/TTS/Admin/API/Addon hiện hữu; lập bảng **reuse / extend / do-not-touch**, kiểm trạng thái service và release SHA thực.
- Đo VPS1/VPS2/VPS3 (nếu tồn tại); bảo toàn provider Kokoro VPS1 và hàng đợi/checkpoint.
- So sánh Ollama / llama.cpp trên máy test: 0.8B quantized, thử 2B nếu đủ RAM; đo warm/cold start, peak RSS, latency p50/p95, tokens/s, ổ đĩa, OOM, concurrency=1, context nhỏ.
- Kiểm tiếng Việt, prompt dài, tool-call, mã nguồn Node.js; định nghĩa bộ câu hỏi và ngưỡng nghiệm thu dựa trên kết quả đo **không tự bịa benchmark**.
- Threat model: prompt injection, tool permission, SSRF, exfiltration, tenant isolation, plugin supply chain, model deserialization, licensing.
- Quyết định **GO/NO-GO**: giữ VPS2 CPU-limited hoặc yêu cầu nâng RAM/GPU/worker riêng, cùng ngân sách/rollback.

**Deliverables:** docs/AI/AI0_BASELINE.md, architecture decision record, model-license register, capacity report, threat model, task decomposition.

**Acceptance:** inventory có nguồn và trạng thái runtime, bảng đo tái lập được, có GO/NO-GO được duyệt. **Phụ thuộc: không.**

### AI1 — Local AI Core (runtime + model registry + worker health)

**Mục tiêu:** Worker LLM CPU tối thiểu, không va chạm production.

Công việc:
- Docker Compose riêng trên môi trường test; pin version/image digest, chạy non-root nếu backend hỗ trợ, giới hạn CPU/RAM/PIDs/log/disk.
- Chỉ bind loopback hoặc đường riêng đã xác thực; không mở port công khai. Secrets qua file/credential store hiện hữu.
- Model registry: provider id, model, digest, quantization, context, capabilities, installed size, status, RAM estimate, license.
- Warm-up/evict, one-active-model policy ở máy 4GB, admission queue, timeout, circuit breaker, health/readiness và lỗi có cấu trúc.
- Định nghĩa backup config (không backup model cache như dữ liệu độc nhất), restore, uninstall an toàn.

**Deliverables:** compose/test manifests, runbook install/rollback, health probes, registry schema/adapter, measured memory profile.

**Acceptance:** API loopback chat PASS, credential/access unauthorized bị từ chối, restart giữ config, overload trả lỗi an toàn, không OOM và không ảnh hưởng Kokoro/core. **Phụ thuộc AI0 GO.**

### AI2 — AI Gateway + Admin AI Management

**Mục tiêu:** Dùng AI Core qua quyền và API đã có, không tạo hệ auth mới.

Công việc:
- Thiết kế adapter thống nhất model/provider, routing, disabled state, fallback có kiểm soát và privacy opt-in.
- Tận dụng API Management / scope hiện hữu; scope mới chỉ khi audit chứng minh cần, không cho API key leo quyền.
- Lịch sử job owner-scoped, private artifacts TTL, usage (thời gian chạy/token/dung lượng/loại lỗi), audit metadata không chứa payload nhạy cảm.
- Admin → Hệ thống nâng cao → AI Management: providers/models/workers/jobs/monitoring và hướng dẫn; tái sử dụng tab Trợ lý AI đã có.
- Metronic 8.2.1, dark/mobile, vi/en và hướng dẫn core_help đầy đủ; infinite scroll 80%, phân trang từ server.

**Deliverables:** API contract/OpenAPI, UI & help vi/en, policies, model/job metrics, unit/integration/browser tests.

**Acceptance:** auth/permission/CSRF/owner isolation/revocation/429/503/reconnect/cleanup/rollbacks PASS; không để client thấy provider token. **Phụ thuộc AI1.**

### AI3 — AI Developer Agent & GitHub-safe automation

**Mục tiêu:** Mở rộng Admin AI Assistant hiện hữu thành quy trình sửa mã kiểm soát được.

Công việc:
- Audit và **tái sử dụng** luồng brief/patch/preview/confirmation/worktree/sandbox đang có; chỉ thêm phần còn thiếu.
- Nhận Issue có scope rõ → phân tích → tạo kế hoạch → chọn file → đề xuất patch → lint/tests → PR. Agent không tự sửa source đang deploy.
- GitHub auth quyền tối thiểu, branch/worktree theo job, provenance ghi base SHA + head SHA, giới hạn paths; chặn source nhạy cảm theo policy.
- Runner network egress allowlist, không mount Docker socket, production volume, host ssh keys, API keys, secret files; giới hạn thời gian/lệnh/chi phí.
- Chỉ PR theo test PASS; Fast CI đúng head là bắt buộc trước merge. Yêu cầu manual approval trước deploy, dữ liệu, auth, migrations, security hay destructive operations. **Không tự dispatch Full CI.**
- Provider AI không đủ chất lượng/tool reliability thì chỉ chuyển sang mode đề xuất (suggest-only).

**Deliverables:** agent adapter, tool policy matrix, approval/receipt/log redaction, branch/PR evidence, adversarial tests.

**Acceptance:** repo sandbox hoạt động, fail-safe với prompt injection, không có quyền production, no-op khi provider lỗi, xử lý retry/idempotency và unknown đúng, không merge PR thiếu gates. **Phụ thuộc AI2; model mạnh cần hardware riêng.**

### AI4 — AI Speech, Translation & Video Localization

**Mục tiêu:** Tạo đường xử lý hoàn chỉnh video/audio → tiếng Việt.

Công việc:
- Thêm ASR CPU, phát hiện ngôn ngữ, timestamps, segmentation/VAD; benchmark chất lượng trên tiếng Việt và ngôn ngữ nguồn.
- Translate text (giữ cue timecodes), thuật ngữ, chỉnh sửa thủ công; xuất TXT/SRT/VTT.
- Tùy chọn TTS bằng **Kokoro đã có**, render subtitle/hard-sub, thay tiếng hoặc lồng tiếng bằng ffmpeg; bảo toàn file gốc, không mặc định xóa audio nguồn.
- Job dài riêng với durable state, checkpoint, cancel/retry, private download, TTL và disk admission. Không dùng generic 300s queue không phù hợp.
- Test các định dạng codec, phụ đề Unicode, alignment, silence, đa speaker; giọng tổng hợp có nhãn AI khi cần, tránh mạo danh và nội dung không có quyền xử lý.

**Deliverables:** addon/API video-localizer, job lifecycle, export formats, chất lượng/latency benchmarks, hướng dẫn vi/en.

**Acceptance:** file ngắn với pipeline end-to-end, quyền owner, pause/cancel/recovery an toàn, video/audio/subtitle đồng bộ trong sai số nghiệm thu xác định tại AI0, không làm hỏng job TTS hiện hữu. **Phụ thuộc AI2; có thể chạy độc lập AI3.**

### AI5 — Document AI / OCR / RAG

**Mục tiêu:** Hỏi-đáp bằng tài liệu của đúng người dùng.

Công việc:
- Parse PDF/DOCX/PPTX/XLSX/HTML bằng Docling, OCR qua plugin chỉ khi cần; lưu provenance theo trang/đoạn.
- Bắt đầu keyword/FTS hoặc chỉ mục tối thiểu; vector/embedding chỉ sau kết quả đo latency/chất lượng và resources.
- ACL tenant/user trên ingestion, index, retrieval, preview và download. Xóa file phải xóa embeddings/index/cache theo chính sách.
- Chunking, citation trang, không giả nguồn; dữ liệu tài liệu và web không được trở thành system/tool instruction.
- Bảo vệ upload: MIME/file signature, archive bombs, malware/scanner nếu cần, size/time limits và encrypted/private storage.

**Deliverables:** ingestion API + worker, index lifecycle, chat with citations, delete/export, test fixtures tiếng Việt.

**Acceptance:** tài liệu chủ A không thể được lấy ở chủ B, trích dẫn chính xác, xóa sạch theo retention, injection bị chặn ở tool boundary, OCR đánh giá được và lỗi trả về có ích. **Phụ thuộc AI2.**

### AI6 — AI Tools / workflow / Website & Android integration

**Mục tiêu:** AI mang lại giá trị sản phẩm nhưng không được tự ý thay đổi hệ thống.

Công việc:
- Registry tool theo capability + scope + schema validation; permission theo user, role, hành động.
- Tools read-only trước (tìm kiếm tài liệu, đọc dữ liệu được phân quyền, health), sau đó preview/confirm cho side effects qua action pipeline hiện có.
- AI chatbot/API thành addon có bật/tắt, theo dõi resources, trạng thái provider và từ chối an toàn khi offline.
- Android native + website: chat/voice/document UI, stream status, hủy job, loading/error và accessibility; dynamic branding và vi/en.
- Nếu cần workflow engine (Dify/n8n), thực hiện license/security/cost review riêng; không mặc định cài toàn bộ công cụ.

**Deliverables:** tool registry, workflow permission contracts, tích hợp Android/web, replay/approval tests.

**Acceptance:** không có tool gọi vượt quyền, pending action luôn yêu cầu phê duyệt, mobile reconnect không lặp side effect, UI hoạt động trên thiết bị thật khi có nghiệm thu, privacy and audit OK. **Phụ thuộc AI2 và AI4/AI5 theo use case.**

### AI7 — Image/Video Generation (GPU-gated; hoãn cho đến khi đủ điều kiện)

**Mục tiêu:** Tạo/chỉnh sửa ảnh và sinh video chất lượng thực tế.

**Điều kiện mở phase:** GPU/VRAM phù hợp, storage, chi phí và license model được duyệt; benchmark khả năng chấp nhận được. **Không khai báo chạy CPU là production-ready.**

Công việc: ComfyUI worker riêng, model/digest pin, job queue resource budgets, upload/download ACL, moderations/safety cho nội dung, provenance/media metadata, GPU health & graceful degradation; không có GPU thì giữ **DEFERRED**.

**Acceptance:** benchmark chất lượng/tốc độ/tài nguyên đạt ngưỡng do chủ hệ thống phê duyệt, không ảnh hưởng VPS1/TTS, restart/cancel và cleanup an toàn. **Phụ thuộc AI2, phần cứng được duyệt.**

### AI8 — Hardening, Release & Operations

**Mục tiêu:** Đủ điều kiện vận hành lâu dài và khôi phục.

Công việc:
- End-to-end, browser mobile vi/en + Android thực tế khi cần, load/soak, fault injection, disk-full/OOM/restart/queue recovery, secret rotation và API key revocation.
- License/SBOM/CVE check và pin upstream; backup/restore metadata, artifact, checkpoint, model manifests, versioned migrations.
- SLO đo lường từ AI0/AI1: latency, success rate, queue age, error class, OOM, CPU, RAM, disk. Alert theo tác động; tránh retention log chứa dữ liệu cá nhân.
- Rollout từng nhóm, kill switch từng provider, canary/rollback exact SHA, kiểm health/readiness và job preservation.
- Runbook incident and capacity upgrade; quan sát phát sinh chi phí điện/cloud/GPU trước khi mở tính năng công khai.

**Acceptance:** ma trận bảo mật, recovery và release evidence PASS; owner nghiệm thu UI/chất lượng; rollback diễn tập có dữ liệu thật trong sandbox; không dựa vào mock hoặc report cũ. **Phụ thuộc các phase đã chọn đưa vào production.**

## 5. Chuỗi ưu tiên, ngân sách nguồn lực & nhánh triển khai

### Critical path

AI0 → AI1 → AI2 → AI3 (Developer)  
AI2 → AI4 (Voice / Video translation)  
AI2 → AI5 (Documents / RAG)  
AI2 + use-case workers → AI6 (Tools / Android / Website)  
AI2 + **GPU approval** → AI7  
Các tính năng dự định phát hành → AI8

**Thứ tự ưu tiên đề xuất:** AI0, AI1, AI2, **AI3**, **AI4**, AI5, AI6, AI8; AI7 xếp sau vì chi phí GPU. Có thể triển khai AI4/AI5 song song nếu đo thấy đủ worker độc lập. Không cài mọi model cùng lúc.

### Cổng hạ tầng (ước lượng định hướng, KHÔNG phải thông số máy đã được đo)

| Tier | CPU/RAM/VRAM | Phạm vi thực tế |
| --- | --- | --- |
| Tier A — existing VPS2 (~2 vCPU / 3.7 GiB theo dữ liệu cũ) | CPU-only, RAM rất nhỏ | Inventory, API, sandbox, model ~0.8B quantized thử nghiệm, ASR/TTS chạy tuần tự; cần kiểm disk còn trống và tránh xung đột |
| Tier B — nâng worker CPU | Khoảng 8–16 GiB RAM, >=4 vCPU tùy workload | Chat 2B/4B, ASR/OCR và job nhỏ có hàng đợi, chưa cam kết agent code mạnh |
| Tier C — model/dev mạnh | 32–64 GiB RAM hoặc GPU >=24 GiB VRAM tùy model/context | Agent coding đa bước/mô hình lớn; phải benchmark trước khi mở tự động PR |
| Tier D — GPU media chuyên dụng | GPU & storage quyết định theo model, có ngân sách riêng | Image/video generation; không làm trên VPS1 production |

RAM cho model phải cộng weights, KV cache, runtime overhead, OS và job buffers. Context cửa sổ quảng cáo không có nghĩa chạy đủ context trên VPS nhỏ. Chi phí dự toán chính thức chỉ lập sau AI0: VPS/GPU, storage egress, backup, license, vận hành và fallback.

## 6. Ma trận bảo mật và release gate

| Đối tượng | Mặc định | Hành động nguy hiểm |
| --- | --- | --- |
| Guest/user | Không nhìn thấy model/provider secret, chỉ job của mình qua quyền hiện có | Không gọi admin tools |
| Addon | Chỉ capability được grant; API key scope phải được xác thực | Không chạy shell/Docker hoặc lấy secrets |
| AI Chat | Chỉ xử lý nội dung và tool read-only đã đăng ký | Không tự sửa DB, cấu hình, user, wallet hoặc host |
| Dev Agent | Worktree/sandbox riêng, network egress tối thiểu, PR là đầu ra | Không root/SSH production, không tự merge/deploy khi thiếu gate; hành động có rủi ro phải duyệt |
| Operator/Admin | Được xem dashboard theo permission; cấu hình qua preview/audit | Recent-auth, confirmation, exact-target pinning và receipt |
| AI Worker | Không tự có credentials/volume/DB production | Job của owner khác phải 404/deny; sandbox failure không phá core |

**DoD mỗi phase:** (1) specification + threat review; (2) targeted test/local benchmark; (3) vi/en Admin Help & UX nếu có UI; (4) Fast CI đúng head; (5) PR/review/merge theo quy định; (6) deploy chỉ theo yêu cầu phù hợp; (7) exact runtime SHA + smoke + metrics + rollback; (8) cập nhật tài liệu trạng thái/evidence. Riêng tài liệu roadmap chỉ được đánh dấu PLANNED, **không giả trạng thái công việc**.

Các ca kiểm thử phải bao phủ: authn/authz/owner isolation, injection, secret exfiltration, oversized inputs, queue flooding, OOM, orphaned jobs, restart, cancelled jobs, corrupted artifacts, CSRF, audit failure, revocation, timeouts và denied external domains.

## 7. Chuẩn hóa dữ liệu & vận hành

- **Model inventory:** model_id, provider_id, version/digest, runtime, quantization, capability, language, license, requirements, deploy state và lịch sử rollback.
- **Jobs:** opaque job_id, owner_id, task_type, provider/model version, status, progress, timestamps, retry/lease, TTL, sanitized error code, artifact refs; payload/file private riêng và mã hóa khi yêu cầu.
- **Usage:** counters, duration, tokens khi provider hỗ trợ, CPU time/disk bytes; không lưu nội dung prompt mặc định.
- **Artifacts:** bucket/path không đoán được; signed/authorized download, checksum, MIME validation, retention, purge. Không đặt user uploads chung đường public.
- **Logging:** tương thích cấu trúc logging hiện có; event/code/i18n presentation, secrets redaction; audit lưu ai xác nhận hành động và evidence SHA nhưng không lưu key/cookie.
- **Retention:** AI0 phải lựa chọn TTL theo loại dữ liệu và luật hiện hành; không sao chép mù TTL TTS 24h sang tài liệu người dùng.
- **Disaster recovery:** metadata, jobs/checkpoint và file phải khôi phục nhất quán. Không ghi TTS và AI job chung một SQLite/volume có thể bị hai worker cùng chạy.

## 8. Mẫu Issue cho các lần triển khai sau

Dùng tên Issue: **[AI0] Audit & capacity**, **[AI1] Local AI Core**, **[AI2] Gateway & Admin**, **[AI3] Developer Agent**, **[AI4] Speech & Video Localization**, **[AI5] Docs/OCR/RAG**, **[AI6] Workflow & Clients**, **[AI7] GPU Media**, **[AI8] Hardening & Release**.

Mỗi Issue phải chỉ ra:
- Baseline commit, docs bắt buộc đọc, module có sẵn phải reuse và phần ngoài phạm vi.
- Checklist deliverables, thử nghiệm có thể tái lập, permission/i18n/security, acceptance và rollback.
- Phụ thuộc đã đủ chứng cứ chưa, host nào, tài nguyên cấp phát và secrets do chủ hệ thống cấp.
- Test liên quan và Fast CI bắt buộc; Full CI **không chạy nếu chưa yêu cầu rõ**.
- PR và evidence từng gate; trạng thái dùng **PLANNED / IN_PROGRESS / BLOCKED / IMPLEMENTED / VERIFIED / DEPLOYED** với bằng chứng, không tự kết luận hoàn tất.

### Câu lệnh khởi động sau này (không thực thi bây giờ)

> Triển khai AI0 theo docs/ROADMAP_AI.md trên isbase64/myapp. Audit trước khi sửa, giữ TTS/Kokoro production nguyên trạng, kiểm VPS resources, lập Go/No-Go và Issue/PR chỉ cho AI0. Chạy tests liên quan và Fast CI; KHÔNG chạy Full CI, không deploy hoặc merge thay đổi runtime nếu chưa đủ gates.

## 9. Quyết định còn mở — giải quyết ở AI0, không tự giả định

1. Có nâng VPS2 hay cấp GPU worker riêng? Ngân sách và mục tiêu latency cho chat/dev agent?
2. AI sẽ chỉ phục vụ admin trước hay mở cho người dùng? Chính sách dữ liệu, retention, quyền dùng tài liệu và giới hạn kỹ thuật theo workload?
3. Lựa chọn model tiếng Việt/code nào có chất lượng đủ theo benchmark thực tế? Có chấp nhận cloud fallback do chủ hệ thống bật không?
4. Dữ liệu video/ảnh/tài liệu có yêu cầu lưu vĩnh viễn hay tự hủy sau TTL?
5. Giữ agent chế độ **PR-only + manual approve** bao lâu trước khi cân nhắc thao tác bổ sung? Mặc định giữ chế độ an toàn.
6. Chỉ tích hợp addon API, hay cần endpoint riêng cho Android/website sau audit contract?

---

**Nhắc lại: Tài liệu này là kế hoạch triển khai về sau. Không có model/worker/service nào được cài, cấu hình production nào được đổi, hoặc phase nào được bắt đầu chỉ vì roadmap được tạo.**
