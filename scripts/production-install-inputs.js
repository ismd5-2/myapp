"use strict";

const fs = require("node:fs");

// Only the root release number is independent of this app's installation.
// A lifecycle script could read npm_package_version, so keep it in that case.
function installInputs(manifest, lock) {
  const root = lock.packages?.[""];
  if (!manifest.version || lock.version !== manifest.version || root?.version !== manifest.version) {
    throw new Error("Production manifest and lockfile versions must match");
  }
  const hooks = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare"];
  if (hooks.some(name => manifest.scripts?.[name])) return { manifest, lock };

  const inputs = structuredClone({ manifest, lock });
  delete inputs.manifest.version;
  delete inputs.lock.version;
  delete inputs.lock.packages[""].version;
  return inputs;
}

if (require.main === module) {
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const { manifest, lock } = installInputs(read("package.json"), read("package-lock.json"));
  fs.mkdirSync("install");
  fs.writeFileSync("install/package.json", JSON.stringify(manifest));
  fs.writeFileSync("install/package-lock.json", JSON.stringify(lock));
}

module.exports = { installInputs };
