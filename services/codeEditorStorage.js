"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const workspace = dir => path.join(path.dirname(dir), ".workspace", path.basename(dir));
const validId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const privateDir = dir => fs.mkdir(dir, { recursive: true, mode: 0o700 });
async function optional(promise) {
  try {
    return await promise;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}
async function durable(file, bytes, mode = 0o600) {
  const handle = await fs.open(file, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    if (mode !== 0o600) await handle.chmod(mode);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function flush(dir) {
  const handle = await fs.open(dir, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

module.exports = { workspace, validId, privateDir, optional, durable, flush };
