# Portable Trace ID & Observability (QuangIT / ismd5)

## Goal
All tracing components are shipped with the same repository and Docker Compose deployment. There is no need to manually install OpenTelemetry, Tempo or Grafana on a new VPS. Docker Engine and the Compose plugin must exist on the host; the application still needs its normal .env, secrets, DNS/proxy and data restoration.

## Deployment modes

**Small VPS (safe default):** TRACING_ENABLED=false, no observability profile. Regular app, MongoDB and Redis continue as before. Zero extra monitoring containers.

**New monitoring-capable VPS (all-in-one):** in the same existing production .env set:

```dotenv
COMPOSE_PROFILES=observability
TRACING_ENABLED=true
OTEL_TRACES_SAMPLE_RATIO=0.10
GRAFANA_ADMIN_PASSWORD=replace-with-strong-random-password
```

Start production using its **existing** Docker Compose deployment workflow. The profile automatically pulls/starts the private OpenTelemetry Collector, Grafana Tempo and Grafana. No additional installation command for these components is necessary.

The UI listens only at `127.0.0.1:3300` on the VPS (unless GRAFANA_PORT is changed). Access through a secured, authenticated proxy or SSH tunnel; **do not** expose Grafana or OTLP receivers directly to the internet. Set GRAFANA_ADMIN_PASSWORD to a strong non-empty value before enabling the profile; otherwise Grafana refuses to start. A password change in .env after Grafana has initialised its volume does not automatically reset the existing Grafana admin account.

The app automatically preloads `instrumentation.js` using NODE_OPTIONS (only inside the app container), and exports spans over the private Compose network to `http://otel-collector:4318/v1/traces`. The collector forwards to Tempo. Trace ID and Span ID are joined to JSON logs whenever a request has an active span. X-Request-ID remains compatible; X-Trace-ID is returned for traced requests.

Environment:
- `TRACING_ENABLED`: opt in to SDK instrumentation; default false.
- `COMPOSE_PROFILES=observability`: opt in to *local* collector/Tempo/Grafana stack.
- `OTEL_TRACES_SAMPLE_RATIO`: 0 to 1 (default 0.10). Sampling decisions propagate via W3C traceparent.
- `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`: override collector destination for a private, secured remote pipeline.
- `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD`, `GRAFANA_PORT`: configure local Grafana.
- `OTEL_SERVICE_NAME`: telemetry identifier; defaults to `myapp-api` and does not hard-code branding.

## Multi-VPS
For multiple app VPSs, deploy the storage/query stack in one trusted monitoring location (such as VPS2). The other VPSs can send via a **private** authenticated tunnel / network. Do not expose ports 4317, 4318, 3200, or 3000 publicly. Use a durable shared/central trace store for HA rather than a local volume if migrating or running multiple monitoring nodes.

## Persistence / migration
- `tempo_data` and `grafana_data` are Docker named volumes with local persistence.
- These volumes **do not magically migrate** to another VPS. Back up/restore if historical traces, Grafana accounts/settings/dashboards matter.
- Tempo retains traces for approximately 72 hours; ongoing disk monitoring and limits are still necessary.
- MongoDB/Redis/app storage, TLS certificates and production secrets must be restored using the normal migration procedure.
- If the collector/Tempo is unavailable, tracing may be temporarily lost; core app should remain available.

## Verification
On a machine with resources for observability:
1. Use your normal production deployment and verify three services: `otel-collector`, `tempo`, and `grafana`.
2. Make an HTTP request to an application endpoint. Its `X-Trace-ID` should match the JSON log Trace ID (when sampled / trace context exists).
3. In Grafana Explore, select Tempo and search by Trace ID.
4. Confirm trace spans show app HTTP, MongoDB and Redis calls and **do not include** secrets or URL query parameters.
5. Restart services and verify persistence.
6. Check disk usage and retention.
7. Run Fast CI before merging and production deployment; never run Full CI without explicit request.

## VPS1 safety
VPS1 observed on 2026-10-22 had ~1.8 GiB RAM and only ~2.5 GiB available disk. Do **not** enable the full local observability profile there until resource headroom is improved. Prefer VPS2 for the backend, once private connectivity is configured and verified.

## Smoke-tested compatibility

Tempo 3.x does not support the old `ingester` and `compactor` top-level blocks. The 3.x monolithic deployment uses `live_store` and `backend_scheduler.provider.compaction`. The collector sends OTLP/HTTP to Tempo. A full smoke test must verify both direct Tempo API and Grafana datasource proxy lookups, including that URL queries are redacted.

## Admin Dashboard: Advanced System → Tracing & Performance

Route: `/admin?tab=core&coreTab=tracing`. Available to administrators with `system.read`; only `system.write` may change slow API alert thresholds. All writes are audited.

- Search using an exact 32-character hexadecimal Trace ID. The backend validates the ID and queries Tempo at the fixed `TEMPO_QUERY_URL` (default `http://tempo:3200`) with a timeout; browser clients never contact private Tempo directly. Nonessential span attributes are stripped. Queries are limited to 2 MB and 300 spans. This is intentionally not a general-purpose Tempo HTTP proxy.
- Waterfall bars show span offsets and durations in milliseconds with service and parent context. Filter by service or show only failed spans. The view reports when the span display limit is reached.
- Slow API alerts monitor completed `/api/` requests via the central request-context middleware. Defaults: 1500 ms threshold, five-minute cooldown per method, route and severity, enabled. Critical events at or above 3× the threshold use existing error/alert channels. Emitted events use SystemLog and admin realtime notifications.
- The 15-minute summary shows completed API request counts and histogram upper-bound p95 from the serving process. Slow and critical counts use up to 300 retained slow requests. The alert table reads paginated MongoDB history and shows the reporting node.
- Route templates are preferred over request URLs in alert logs. Full URL query strings and arbitrary Tempo span attributes are not returned to the Admin UI.
- If tracing is disabled, slow API alerts can still be logged. The waterfall view requires Tempo to contain a sampled trace.
- Admin-side refresh and navigation dispose scroll listeners and ignore responses after tab teardown.
- System Logs and API Monitor link from valid Trace IDs to the waterfall. Use the links beside a lookup to return to records with the exact ID. API Monitor retains a Trace ID when normal history recording is on, with its existing seven-day retention. Each view uses its existing read permission.
- Avoid attaching secrets in span names or user-defined instrumentation. Only connect Tempo over an authorized private network (such as the Compose network); do not expose port 3200 to the internet.

## Centralized monitoring on VPS2; portable production VPS

See [CENTRAL_TELEMETRY_MIGRATION.md](CENTRAL_TELEMETRY_MIGRATION.md) for the recommended
setup: central Collector/Tempo/Grafana stay on VPS2, and production Docker Compose
runs the optional `telemetry-tunnel` profile for encrypted, key-pinned access.
Moving production to a new Docker-ready VPS then means restoring the same deployment
configuration and secrets, not manually reinstalling observability services.
