/**
 * Optional OpenTelemetry bootstrap loaded before server.js by Docker Compose.
 * Disabled installations do not initialise SDK or connect to the collector.
 */

// Scrub sensitive query strings after instrumentation finishes populating spans.
function scrubUrls(span) {
  for (const key of ["url.full", "url.path", "http.url", "http.target", "url.query"]) {
    const value = span.attributes?.[key];
    if (typeof value !== "string") continue;
    span.attributes[key] =
      key === "url.query"
        ? "[redacted]"
        : value
            .split("?")[0]
            .replace(/\/bot\d+(?::|%3A)[^/]+/gi, "/bot[redacted]")
            .replace(/(\/(?:telegram-bot|telegram|zalo)\/webhook\/)[^/?]+/gi, "$1[redacted]");
  }
}

let sdk;
if (/^(true|1|on)$/i.test(process.env.TRACING_ENABLED || "")) {
  const { matches } = require("./services/urlBlocklistMatcher");
  const { NodeSDK } = require("@opentelemetry/sdk-node");
  const { BatchSpanProcessor } = require("@opentelemetry/sdk-trace");
  const { getNodeAutoInstrumentations } = require("@opentelemetry/auto-instrumentations-node");
  const { OTLPTraceExporter } = require("@opentelemetry/exporter-trace-otlp-http");

  // The request/response hooks alone run too early for some attributes. Scrub
  // again immediately before spans enter the exporter batch.
  class SafeBatchSpanProcessor extends BatchSpanProcessor {
    onEnd(span) {
      scrubUrls(span);
      super.onEnd(span);
    }
  }

  const batchDelay = Number(process.env.OTEL_BSP_SCHEDULE_DELAY);
  sdk = new NodeSDK({
    spanProcessors: [
      new SafeBatchSpanProcessor({
        ...(Number.isSafeInteger(batchDelay) && batchDelay > 0 && batchDelay <= 2147483647
          ? { scheduledDelayMillis: batchDelay }
          : {}),
        exporter: new OTLPTraceExporter({
          url: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || "http://otel-collector:4318/v1/traces"
        })
      })
    ],
    instrumentations: [
      getNodeAutoInstrumentations({
        "@opentelemetry/instrumentation-fs": { enabled: false },
        "@opentelemetry/instrumentation-http": {
          ignoreOutgoingRequestHook: options =>
            options.hostname === "api.telegram.org" ||
            options.host === "api.telegram.org" ||
            options.hostname === "bot-api.zaloplatforms.com" ||
            options.host === "bot-api.zaloplatforms.com",
          ignoreIncomingRequestHook: req => matches(req.headers.host, req.method, req.url),
          requestHook: scrubUrls,
          responseHook: scrubUrls
        },
        "@opentelemetry/instrumentation-redis": {
          requireParentSpan: true,
          dbStatementSerializer: () => "[redacted]"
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
