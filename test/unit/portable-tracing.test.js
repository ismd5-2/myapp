const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const file = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("trace collector and UI ship with docker compose in an opt-in profile", () => {
  const compose = file("docker-compose.yml");
  assert.match(compose, /otel-collector:/);
  assert.match(compose, /tempo:/);
  assert.match(compose, /grafana:/);
  assert.match(compose, /profiles: \["observability"\]/);
  assert.match(compose, /127\.0\.0\.1:\$\{GRAFANA_PORT:-3300\}:3000/);
  assert.match(compose, /GRAFANA_ADMIN_PASSWORD must be configured/);
});

test("instrumentation is opt-in and configured for private OTLP", () => {
  const bootstrap = file("instrumentation.js");
  assert.match(bootstrap, /TRACING_ENABLED/);
  assert.match(bootstrap, /getNodeAutoInstrumentations/);
  assert.match(bootstrap, /enhancedDatabaseReporting: false/);
  assert.match(bootstrap, /class SafeBatchSpanProcessor extends BatchSpanProcessor/);
});

test("URL scrubber removes query secrets from exported spans", () => {
  const { scrubUrls } = require("../../instrumentation");
  const attributes = {
    "url.full": "https://example.com/account?access_token=very-private",
    "http.url": "https://example.com/route?token=hidden",
    "http.target": "/reset?secret=abc",
    "url.query": "token=hidden"
  };
  const span = {
    attributes,
    setAttribute(key, value) {
      this.attributes[key] = value;
    }
  };
  scrubUrls(span);
  assert.equal(attributes["url.full"], "https://example.com/account");
  assert.equal(attributes["http.url"], "https://example.com/route");
  assert.equal(attributes["http.target"], "/reset");
  assert.equal(attributes["url.query"], "[redacted]");
});

test("request and system logs keep correlation identifiers", () => {
  assert.match(file("middleware/requestContext.js"), /X-Trace-ID/);
  assert.match(file("services/logger.js"), /traceId/);
});

test("observability stack ships a bounded local Tempo retention", () => {
  assert.match(file("deploy/observability/tempo.yaml"), /block_retention: 72h/);
  assert.match(file("deploy/observability/otel-collector.yaml"), /memory_limiter:/);
});
