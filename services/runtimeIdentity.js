const crypto = require("node:crypto");
const os = require("node:os");

const instanceId = crypto.randomUUID();
function nodeId() {
  return String(process.env.VPS_NODE_ID || "primary:" + os.hostname()).slice(0, 160);
}
function role() {
  const value = process.env.APP_PROCESS_ROLE || "combined";
  if (!["combined", "web", "worker"].includes(value)) throw new Error("invalid_process_role");
  return value;
}
function recoveryKey(moduleId) {
  return (
    "v2:" +
    crypto
      .createHash("sha256")
      .update(JSON.stringify([nodeId(), instanceId, moduleId]))
      .digest("hex")
  );
}
module.exports = { nodeId, instanceId, role, recoveryKey };
