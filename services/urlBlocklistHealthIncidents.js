const crypto = require("node:crypto");
const os = require("node:os");
const Incident = require("../models/Incident");
const incidents = require("./incidents");
const lock = require("./operationLock");
const runtime = require("./runtimeIdentity");

function readings(health) {
  if (health.status === "unknown") return {};
  return {
    policy: health.reason || (health.verified == null ? "revision_unavailable" : false),
    counter: health.counter === "local" ? "local_counter" : health.counter === "redis" ? false : undefined
  };
}

function createObserver(write) {
  const state = new Map();
  let pending;
  return function observe(health) {
    if (pending) return pending;
    pending = (async () => {
      const current = readings(health);
      for (const component of ["policy", "counter"]) {
        const signal = current[component];
        const sample = state.get(component) || { settled: undefined, count: 0 };
        if (signal === undefined || signal === sample.settled) {
          sample.count = 0;
        } else {
          const failed = signal !== false;
          sample.count = sample.failed === failed ? Math.min(3, sample.count + 1) : 1;
          if (sample.settled !== undefined && (sample.settled !== false) === failed) {
            sample.settled = signal;
            sample.count = 0;
          }
          sample.failed = failed;
        }
        state.set(component, sample);
        if (sample.count < 3) continue;
        try {
          await write(component, signal, health.verified);
          sample.settled = signal;
          sample.count = 0;
        } catch {
          // Wait for a fresh observation window before retrying a failed write.
          sample.count = 0;
        }
      }
    })().finally(() => {
      pending = null;
    });
    return pending;
  };
}

const titles = {
  policy: "URL Blocklist revision check degraded",
  counter: "URL Blocklist sensitive-path counter using local fallback"
};
const actions = {
  policy: "Check Fleet revision, Redis connectivity and MongoDB availability in System Health.",
  counter: "Check Redis connectivity and command timeouts in System Health."
};

async function save(component, signal, revision) {
  const instanceKey = [runtime.nodeId(), runtime.role(), os.hostname()].join("/");
  const key = crypto.createHash("sha256").update(instanceKey).digest("hex");
  const payload = {
    host: os.hostname(),
    message: titles[component],
    path: "url-blocklist",
    module: "url-blocklist",
    level: "warn",
    error: { code: "url_blocklist." + component, message: key },
    health: { nodeId: runtime.nodeId(), reason: signal, revision, action: actions[component] }
  };
  const fingerprint = incidents.fingerprint(payload);
  await lock.run(
    "url-blocklist-health",
    async ({ assert }) => {
      const item = await Incident.findOne({ fingerprint })
        .select("_id status lastSeenAt _trash")
        .lean()
        .maxTimeMS(1500);
      assert();
      if (item?._trash) return;
      if (signal === false) {
        if (item?.status === "open") {
          await incidents.setStatus(item._id, "resolved", null, {
            expectedStatus: "open",
            lastSeenAt: item.lastSeenAt
          });
        }
      } else if (!item || item.status === "resolved") {
        await incidents.capture(payload);
      }
    },
    { key: "url-blocklist-health:" + fingerprint }
  );
}

const observe = createObserver(save);
function tick(health) {
  if (process.env.URL_BLOCKLIST_V2_HEALTH_INCIDENTS === "true") return observe(health());
}

module.exports = { createObserver, tick };
