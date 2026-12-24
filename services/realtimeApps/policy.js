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
  return (await Policy.findById("core").lean()) || { enabled: false, apps: 3, revision: 0 };
}
module.exports = { configured, host: configured ? host : "", permitted, policy };
