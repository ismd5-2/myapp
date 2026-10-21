const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

test("remote observability starts through an opt-in Compose profile without host ports", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /telemetry-tunnel:/);
  assert.match(compose, /profiles: \["remote-observability"\]/);
  const tunnel = compose.split(/\n  telemetry-tunnel:/)[1].split(/\n  # Enable this stack/)[0];
  assert.doesNotMatch(tunnel, /^    ports:/m);
  assert.match(tunnel, /read_only: true/);
  assert.match(tunnel, /no-new-privileges:true/);
  assert.match(tunnel, /TELEMETRY_SSH_KNOWN_HOSTS_B64/);
  assert.match(tunnel, /TELEMETRY_SSH_KEY_B64/);
});

test("centralized VPS2 monitoring binds management and ingestion ports to loopback only", () => {
  const central = read("deploy/observability/docker-compose.central.yml");
  for (const binding of ["127.0.0.1:3200:3200", "127.0.0.1:4318:4318", "127.0.0.1:${GRAFANA_PORT:-3300}:3000"])
    assert.ok(central.includes(binding), binding);
  assert.match(central, /GRAFANA_ADMIN_PASSWORD must be configured/);
  assert.match(central, /tempo_data:/);
  assert.match(central, /grafana_data:/);
});

test("tunnel only forwards Tempo API and OTLP over pinned SSH, failing closed on missing secrets", () => {
  const shell = read("deploy/observability/ssh-tunnel/entrypoint.sh");
  assert.match(shell, /StrictHostKeyChecking=yes/);
  assert.match(shell, /BatchMode=yes/);
  assert.match(shell, /ExitOnForwardFailure=yes/);
  assert.match(shell, /127.0.0.1:4318/);
  assert.match(shell, /127.0.0.1:3200/);
  assert.match(shell, /TELEMETRY_SSH_KEY_B64/);
  assert.match(shell, /TELEMETRY_SSH_KNOWN_HOSTS_B64/);
  assert.doesNotMatch(shell, /StrictHostKeyChecking=no/);
});

test("migration documentation preserves data, secrets, DNS and bootstrap boundaries", () => {
  const guide = read("docs/CENTRAL_TELEMETRY_MIGRATION.md");
  assert.match(guide, /cloud-init/);
  assert.match(guide, /MongoDB/);
  assert.match(guide, /Docker Engine/);
  assert.match(guide, /COMPOSE_PROFILES=remote-observability/);
  assert.match(guide, /Rollback/);
});
