"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const run = promisify(require("node:child_process").execFile);
const root = path.resolve(__dirname, "..");
const directory = path.join(root, "node_modules/.code-editor-vendor");
let preparing;
async function valid() {
  try {
    const expected = require("../scripts/build-code-editor").identity();
    const receipt = JSON.parse(await fs.readFile(path.join(directory, "build.json"), "utf8"));
    if (
      !Object.keys(expected).every(key => expected[key] === receipt[key]) ||
      !receipt.hashes?.["editor.js"] ||
      !receipt.hashes?.["collaboration.js"]
    )
      return false;
    for (const [name, hash] of Object.entries(receipt.hashes)) {
      if (path.basename(name) !== name || !/^[a-f0-9]{64}$/.test(hash)) return false;
      if (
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
  if (!preparing)
    preparing = (async () => {
      if (await valid()) return directory;
      const staging = directory + "." + crypto.randomUUID();
      try {
        await run(process.execPath, [path.join(root, "scripts/build-code-editor.js"), staging], {
          timeout: 120000,
          maxBuffer: 1024 * 1024
        });
        try {
          await fs.rename(staging, directory);
        } catch (error) {
          if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
          if (!(await valid())) {
            // The installed source changed. Existing readers keep their open files; publish only a complete build.
            const previous = directory + ".old." + crypto.randomUUID();
            await fs.rename(directory, previous);
            await fs.rename(staging, directory);
            await fs.rm(previous, { recursive: true, force: true });
          }
        }
        if (!(await valid())) throw new Error("Editor build receipt mismatch");
        return directory;
      } finally {
        await fs.rm(staging, { recursive: true, force: true });
      }
    })().catch(error => {
      preparing = null;
      throw error;
    });
  return preparing;
}
module.exports = { directory, ensure };
