const fs = require("node:fs");
const Policy = require("../../models/RealtimePolicy");
const flags = require("../featureFlags");
const host = String(process.env.REALTIME_APPS_HOST || "").toLowerCase();
const configured = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host);
function permitted(user) {
  return Boolean(
    user &&
    user.status === "active" &&
    user.active !== false &&
    !(new Date(user.accountControl?.lockedUntil).getTime() > Date.now()) &&
    !user.archivedAt &&
    (user.role === "admin" || flags.enabled("realtime.apps", { user }))
  );
}
async function policy() {
  const saved = await Policy.findById("core").lean();
  if (saved) return saved;
  // Only a fresh managed installation with a host-verified TLS route defaults to the Admin pilot.
  let enabled = false;
  if (configured && process.env.QRT_MANAGED === "1") {
    try {
      const receipt = fs.statSync("/run/realtime-ops/ready");
      enabled = receipt.isFile() && receipt.uid === 0 && Date.now() - receipt.mtimeMs < 900000;
    } catch {
      // DNS, certificates and the host operator may still be provisioning.
    }
  }
  return { enabled, apps: 3, revision: 0 };
}
module.exports = { configured, host: configured ? host : "", permitted, policy };
