#!/usr/bin/env node
// Read-only source identity probe, mounted into a trusted image by the host.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createReadStream } = require("node:fs");
async function main() {
  const root = process.cwd();
  const digest = crypto.createHash("sha256");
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
  async function walk(directory) {
    for (const name of (await fs.readdir(directory)).sort()) {
      const target = path.join(directory, name),
        relative = path.relative(root, target);
      if (excluded.some(item => relative === item || relative.startsWith(item + "/")) || name.startsWith(".env"))
        continue;
      const stat = await fs.lstat(target);
      if (stat.isDirectory()) await walk(target);
      else if (stat.isFile()) {
        const hash = crypto.createHash("sha256");
        for await (const bytes of createReadStream(target)) hash.update(bytes);
        digest.update(JSON.stringify([relative, stat.size, hash.digest("hex")]));
      } else throw new Error("unsafe_source_entry");
    }
  }
  await walk(root);
  console.log(JSON.stringify({ sha256: digest.digest("hex") }));
}
main().catch(() => (process.exitCode = 1));
