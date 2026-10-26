"use strict";
// Run in the OLD serving app before image replacement; record v1 draft ancestors
// against that image's exact source, never the incoming release.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const base = path.join(process.env.ADDON_ROOT || "/app/addon-data", "code-editor");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
async function main() {
  if (!/^[a-f0-9]{40}$/.test(process.env.RELEASE_SHA || "")) throw new Error("unknown_release");
  const owners = await fs.readdir(base, { withFileTypes: true }).catch(e => {
    if (e.code !== "ENOENT") throw e;
    return [];
  });
  let migrated = 0;
  for (const owner of owners) {
    if (!owner.isDirectory() || !/^[a-f0-9]{24}$/.test(owner.name)) continue;
    const dir = path.join(base, owner.name);
    if (await fs.lstat(path.join(dir, ".baseline.json")).catch(() => null)) continue;
    const lock = path.join(dir, ".lock");
    await fs.mkdir(lock); // Active writes must finish before deployment/migration.
    try {
      const hashes = {};
      async function walk(folder, prefix = "") {
        for (const item of await fs.readdir(folder, { withFileTypes: true })) {
          if (item.name.startsWith(".") || ["node_modules", "runtime", "uploads"].includes(item.name)) continue;
          const name = prefix ? prefix + "/" + item.name : item.name;
          if (item.isDirectory()) await walk(path.join(folder, item.name), name);
          else if (item.isFile()) {
            const source = path.join("/app", name);
            try {
              if ((await fs.realpath(source)) !== source || !(await fs.stat(source)).isFile()) continue;
              hashes[name] = hash(await fs.readFile(source));
            } catch (e) {
              if (e.code !== "ENOENT") throw e;
            }
          }
        }
      }
      await walk(dir);
      await fs.writeFile(path.join(dir, ".baseline.json"), JSON.stringify({ sha: process.env.RELEASE_SHA, hashes }), {
        mode: 0o600,
        flag: "wx"
      });
      migrated++;
    } finally {
      await fs.rmdir(lock);
    }
  }
  console.log("Editor baseline migration:", migrated, "workspace(s)");
}
main().catch(error => {
  console.error("Editor baseline migration failed:", error.code || error.message);
  process.exitCode = 1;
});
