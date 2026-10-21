/**
 * Optional OpenTelemetry bootstrap loaded before server.js by Docker Compose.
 * Disabled installations do not initialise SDK or connect to the collector.
 */

// Scrub sensitive query strings before spans leave the application process.
function scrubUrls(span) {
  for (const key of ["url.full", "http.url", "http.target", "url.query"]) {
    const value = span.attributes?.[key];
    if (typeof value !== "string") continue;
    span.setAttribute(key, key === "url.query" ? "[redacted]" : value.split("?")[0]);
  }
}

let sdk;
if (/^(true|1|on)$/i.test(process.env.TRACING_ENABLED || "")) {
  const { NodeSDK } = require("@opentelemetry/sdk-node");
  const { getNodeAutoInstrumentations } = require("@opentelemetry/auto-instrumentations-node");
  const { OTLPTraceExporter } = require("@opentelemetry/exporter-trace-otlp-http");

  sdk = new NodeSDK({
    traceExporter: new OTLPTraceExporter({
      url: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || "http://otel-collector:4318/v1/traces"
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        "@opentelemetry/instrumentation-fs": { enabled: false },
        "@opentelemetry/instrumentation-http": {
          requestHook: scrubUrls,
          responseHook: scrubUrls
        },
        "@opentelemetry/instrumentation-mongodb": {
          enhancedDatabaseReporting: false,
          dbStatementSerializer: () => "[redacted]"
        }
      })
    ]
  });
  sdk.start();
}

module.exports = {
  enabled: Boolean(sdk),
  scrubUrls,
  shutdown: () => (sdk ? sdk.shutdown() : Promise.resolve())
};
