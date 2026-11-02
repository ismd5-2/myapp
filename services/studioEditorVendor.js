"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const run = promisify(require("node:child_process").execFile);
const root = path.resolve(__dirname, "..");
const directory = path.resolve(process.env.STUDIO_VENDOR_ROOT || path.join(root, "node_modules/.studio-editor-vendor"));
let pending;
async function valid() {
  try {
    const expected = require("../scripts/build-studio-editor").identity(),
      receipt = JSON.parse(await fs.readFile(path.join(directory, "build.json"), "utf8"));
    if (
      !Object.keys(expected).every(key => receipt[key] === expected[key]) ||
      !receipt.hashes?.["ckeditor.js"] ||
      !receipt.hashes?.["ckeditor.css"]
    )
      return false;
    for (const [name, hash] of Object.entries(receipt.hashes)) {
      if (
        path.basename(name) !== name ||
        !/^[a-f0-9]{64}$/.test(hash) ||
        crypto
          .createHash("sha256")
          .update(await fs.readFile(path.join(directory, name)))
          .digest("hex") !== hash
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
async function ensure() {
  if (!pending)
    pending = (async () => {
      if (await valid()) return directory;
      const staging = directory + "." + crypto.randomUUID();
      await fs.mkdir(path.dirname(directory), { recursive: true });
      try {
        await run(process.execPath, [path.join(root, "scripts/build-studio-editor.js"), staging], {
          timeout: 120000,
          maxBuffer: 1048576
        });
        try {
          await fs.rename(staging, directory);
        } catch (error) {
          if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
          if (!(await valid())) {
            const old = directory + ".old." + crypto.randomUUID();
            await fs.rename(directory, old);
            await fs.rename(staging, directory);
            await fs.rm(old, { recursive: true, force: true });
          }
        }
        if (!(await valid())) throw new Error("Studio editor build receipt mismatch");
        return directory;
      } finally {
        await fs.rm(staging, { recursive: true, force: true });
      }
    })().catch(error => {
      pending = null;
      throw error;
    });
  return pending;
}
module.exports = { directory, valid, ensure };
