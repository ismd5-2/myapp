# Centralized telemetry on VPS2 and portable production deployments

## Architecture

- **VPS2** hosts `otel-collector`, `tempo` and `grafana` using `deploy/observability/docker-compose.central.yml`. OTLP (4318), Tempo API (3200) and Grafana (3300) bind **only 127.0.0.1**. Volumes `ismd5-monitoring_tempo_data` and `ismd5-monitoring_grafana_data` persist across restarts.
- **Production VPS** runs normal Docker Compose application containers plus optional `telemetry-tunnel` with profile `remote-observability`. This small read-only container opens a pinned, SSH-key-authenticated tunnel **outbound** to VPS2 (not an inbound public port). The app communicates by Docker DNS service name `telemetry-tunnel`.
- SSH account `telemetry_tunnel` on VPS2 accepts only local forwarding to `127.0.0.1:4318` and `127.0.0.1:3200`; interactive shell is disabled. The SSH private key and pinned VPS2 host key are deployment secrets, **never committed to Git**.
- Sampling defaults to 10% to reduce production RAM/CPU and VPS2 storage use. Slow API alerts in the Admin still work independently of sampling.

## Configure VPS2 once

From the directory `deploy/observability` in the deployed repository, use the dedicated Compose file:

```sh
docker compose -f docker-compose.central.yml --env-file .env up -d
```

Place a strong `GRAFANA_ADMIN_PASSWORD` in a **private** `.env` in that directory. Do not expose ports 3200, 4318, 3300 on the VPS public IP. In the SSH daemon, create a dedicated account/key limited to forwarding to the two localhost endpoints. For each production host, keep its key restricted and revocable. For a larger/multi-region deployment use a true HA backend/shared object storage, not local Tempo volumes.

## Portable production settings

Retain these **private deployment settings** with the production backup/migration package (NOT Git). On a new Docker-ready VPS, restore them through the same secure deployment flow as other production secrets:

```dotenv
TRACING_ENABLED=true
COMPOSE_PROFILES=remote-observability
OTEL_TRACES_SAMPLE_RATIO=0.10
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://telemetry-tunnel:4318/v1/traces
TEMPO_QUERY_URL=http://telemetry-tunnel:3200
TELEMETRY_SSH_HOST=VPS2_ADDRESS_OR_STABLE_DNS
TELEMETRY_SSH_PORT=22
TELEMETRY_SSH_USER=telemetry_tunnel
TELEMETRY_SSH_KEY_B64=BASE64_OF_RESTRICTED_ED25519_PRIVATE_KEY
TELEMETRY_SSH_KNOWN_HOSTS_B64=BASE64_OF_PINNED_VPS2_SSH_HOST_KEY_LINE
```

Then use the **normal Docker Compose production deployment**; profile `remote-observability` starts the tunnel automatically. The image contains an OpenSSH client; **no separate tunnel, VPN or observability package is installed on the production host**. No host ports are exposed by the tunnel container. If VPS2 is unavailable, application HTTP requests must remain available; spans temporarily cannot be exported, while slow API alerts can still be recorded locally.

**Migrating production to a new VPS without terminal commands:** provision the new machine with Docker Engine and Docker Compose (for example, select a prebuilt Docker image or provide provider cloud-init). Then let the project's deployment/restore mechanism copy the production repository, encrypted secrets including the restricted tunnel key and pinned host key, application database/volume backups, and proxy/DNS/TLS configuration. Finally activate normal Compose deployment from the deployment UI/provider automation. Merely copying a Docker image does **not** migrate MongoDB, Redis, files, TLS or secrets. This repository makes tracing portable, but cannot itself install Docker onto an entirely bare host without some external bootstrap mechanism.

When the production VPS IP changes, this outbound tunnel **does not require updating VPS2's trusted client-IP list**, because access relies on the restricted SSH key, not the source IP. If the telemetry VPS2 IP changes, update `TELEMETRY_SSH_HOST`; the pinned host key remains valid if the same host keys are restored. If the VPS2 host key rotates, validate the new fingerprint out of band before updating the pinned key. Rotate the SSH tunnel key if the production environment is compromised.

## Verification

1. `docker compose ps`: app, MongoDB, Redis and `telemetry-tunnel` are running; tunnel logs show no authentication error.
2. API health endpoints remain healthy.
3. A sampled HTTP request returns a 32-hex `X-Trace-ID`, matched in app logs. Query that ID in Admin → Advanced System → Tracing & Performance (Tempo-backed waterfall).
4. Verify Collector/Tempo/Grafana on VPS2; Grafana datasource `tempo` is provisioned, query returns trace.
5. Restart only the tunnel container to verify auto-reconnect; restart Tempo to confirm volume persistence.
6. Check VPS2 disk retention and production memory/swap regularly.
7. Keep `COMPOSE_PROFILES=observability` **off** on small production VPSs; don't run Grafana locally there.

## Rollback

Set `TRACING_ENABLED=false` and remove `remote-observability` from `COMPOSE_PROFILES`; recreate only the production app using the normal deploy path, then stop the tunnel service. Central traces remain on VPS2 for the configured 72-hour retention. Avoid accidental `down -v` on either production or central monitoring: it removes persistent volumes.
