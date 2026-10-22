"use strict";
const fs = require("node:fs"),
  crypto = require("node:crypto"),
  path = require("node:path");
const ROOT = "/opt/ismd5/build-center/hot-updates";
const KEY = "/root/.ismd5-hot-update/signing-private.pem";
const defs = Object.freeze({
  notifyvn: { pkg: "com.ismd5.notifyvn", values: { dedupeSeconds: 30 } },
  "android-agent": { pkg: "com.ismd5.agent", values: { reconnectMaxDelayMs: 15000 } }
});
function validate(app, data) {
  const cfg = defs[app];
  if (!cfg) throw Error("UNKNOWN_APP");
  if (Object.keys(data).some(key => !["notice", ...Object.keys(cfg.values)].includes(key)))
    throw Error("UNSUPPORTED_VALUE");
  if (typeof data.notice !== "string" || data.notice.length > 120 || /[\u0000-\u0008]/.test(data.notice))
    throw Error("INVALID_NOTICE");
  if (
    app === "notifyvn" &&
    (!Number.isInteger(data.dedupeSeconds) || data.dedupeSeconds < 15 || data.dedupeSeconds > 60)
  )
    throw Error("INVALID_DEDUPE");
  if (
    app === "android-agent" &&
    (!Number.isInteger(data.reconnectMaxDelayMs) || data.reconnectMaxDelayMs < 5000 || data.reconnectMaxDelayMs > 30000)
  )
    throw Error("INVALID_RECONNECT");
}
function publish(app, revision, minVersionCode, maxVersionCode, values) {
  validate(app, values);
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Number.isSafeInteger(minVersionCode) ||
    minVersionCode < 1 ||
    !Number.isSafeInteger(maxVersionCode) ||
    maxVersionCode < minVersionCode
  )
    throw Error("INVALID_REVISION");
  const payload = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      packageName: defs[app].pkg,
      revision,
      minVersionCode,
      maxVersionCode,
      values
    }),
    "utf8"
  );
  if (payload.length > 4096) throw Error("OVERSIZE");
  const signature = crypto.sign("sha256", payload, fs.readFileSync(KEY)).toString("base64");
  const envelope = JSON.stringify({ schemaVersion: 1, payload: payload.toString("base64"), signature });
  const target = path.join(ROOT, app, "latest.json");
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
  const old = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, "utf8")) : null;
  if (old) {
    const previous = JSON.parse(Buffer.from(old.payload, "base64"));
    if (revision <= previous.revision) throw Error("REPLAY_REVISION");
    fs.copyFileSync(target, path.join(ROOT, app, "previous.json"));
  }
  const temp = target + ".tmp";
  fs.writeFileSync(temp, envelope + "\n", { mode: 0o644 });
  fs.renameSync(temp, target);
  console.log("SIGNED_HOT_RELEASE", app, revision, payload.length);
}
if (require.main === module) {
  const [app, revision, min, max, notice = ""] = process.argv.slice(2);
  const defsFor = defs[app];
  if (!defsFor) throw Error("Unknown app");
  publish(app, Number(revision), Number(min), Number(max), { ...defsFor.values, notice });
}
module.exports = { validate, publish };
