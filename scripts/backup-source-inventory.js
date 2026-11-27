#!/usr/bin/env node
// Read-only source identity probe, mounted into a trusted image by the host.
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

async function inventory(root = process.cwd(), { collect = false, maxEntries = 1000000, assert = () => {} } = {}) {
  root = path.resolve(root);
  const digest = crypto.createHash("sha256"),
    files = collect ? new Map() : null;
  const excluded = [
    "backups",
    "node_modules",
    ".git",
    "public/uploads",
    "public/custom",
    "addon-data",
    "locales/runtime",
    "nginx-error-pages"
  ];
  let entries = 0,
    metadataBytes = 0;
  async function walk(directory) {
    for (const name of (await fs.readdir(directory)).sort()) {
      assert();
      const target = path.join(directory, name),
        relative = path.relative(root, target).split(path.sep).join("/");
      if (excluded.some(item => relative === item || relative.startsWith(item + "/")) || name.startsWith(".env"))
        continue;
      metadataBytes += Buffer.byteLength(relative);
      if (
        ++entries > maxEntries ||
        metadataBytes > 16 * 1024 ** 2 ||
        Buffer.byteLength(relative) > 4096 ||
        relative.split("/").length > 128 ||
        /[\x00-\x1f\x7f\\]/.test(relative)
      )
        throw new Error("unsafe_source_entry");
      const stat = await fs.lstat(target);
      if (stat.isDirectory()) await walk(target);
      else if (stat.isFile()) {
        const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const actual = await handle.stat();
          if (!actual.isFile() || actual.ino !== stat.ino || actual.dev !== stat.dev)
            throw new Error("unsafe_source_entry");
          const hash = crypto.createHash("sha256");
          let bytes = 0;
          for await (const chunk of handle.createReadStream({ autoClose: false })) {
            assert();
            bytes += chunk.length;
            hash.update(chunk);
          }
          if (bytes !== actual.size) throw new Error("source_changed");
          digest.update(JSON.stringify([relative, bytes, hash.digest("hex")]));
          files?.set(relative, { executable: Boolean(actual.mode & 0o111), bytes });
        } finally {
          await handle.close();
        }
      } else throw new Error("unsafe_source_entry");
    }
  }
  await walk(root);
  assert();
  return { sha256: digest.digest("hex"), ...(files ? { files } : {}) };
}

if (require.main === module)
  inventory()
    .then(value => console.log(JSON.stringify(value)))
    .catch(() => (process.exitCode = 1));
module.exports = { inventory };
