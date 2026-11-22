"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const addons = require("../services/addons/package");

async function main([source, destination, ...extra]) {
  if (!source || !destination || extra.length || path.extname(destination) !== ".zip") {
    throw new Error("Usage: node scripts/pack-personal-addon.js ADDON_DIRECTORY NEW_OUTPUT.zip");
  }
  const archive = await addons.archiveDirectory(path.resolve(source));
  await addons.inspect(archive);
  await fs.writeFile(path.resolve(destination), archive, { flag: "wx", mode: 0o600 });
  process.stdout.write(path.resolve(destination) + "\n");
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(error.i18nKey || error.message);
  process.stderr.write("\n");
  process.exitCode = 1;
});
