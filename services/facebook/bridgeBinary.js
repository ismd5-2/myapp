"use strict";
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { isAbsolute } = require("node:path");
const bundled = "/opt/quangit-facebook/bin/fbchat-bridge-e2ee";
let verified;

// The image receipt is copied from the locked wheel, never computed from the download.
// A partial or broken operator override must not select a different binary.
function bridgeBinary(env = process.env) {
  try {
    const override = env.FBCHAT_E2EE_BIN !== undefined || env.FBCHAT_E2EE_SHA256 !== undefined;
    const path = override ? env.FBCHAT_E2EE_BIN : bundled;
    if (!path || !isAbsolute(path)) return null;
    const file = fs.statSync(path, { bigint: true });
    if (!file.isFile() || !file.size || file.size > 67108864n) return null;
    fs.accessSync(path, fs.constants.X_OK | fs.constants.R_OK);
    const digest = override ? env.FBCHAT_E2EE_SHA256 : fs.readFileSync(path + ".sha256", "ascii").trim();
    if (!/^[a-f0-9]{64}$/i.test(digest || "")) return null;
    const fingerprint = [path, file.dev, file.ino, file.size, file.ctimeNs, file.mtimeNs].join(":");
    if (verified?.fingerprint !== fingerprint)
      verified = { fingerprint, hash: createHash("sha256").update(fs.readFileSync(path)).digest("hex") };
    if (verified.hash !== digest.toLowerCase()) return null;
    // The Python SDK independently checks this pin again at process launch.
    return { FBCHAT_E2EE_BIN: path, FBCHAT_E2EE_SHA256: verified.hash };
  } catch {
    return null;
  }
}
module.exports = { bridgeBinary };
