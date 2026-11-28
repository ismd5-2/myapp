"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { inventory } = require("../services/ciEconomy");
const target = path.join(__dirname, "../ops/ci-test-registry.json");
const files = inventory().map(item => item.file);
if (files.length < 600) throw Error("Test source tree incomplete; refusing to regenerate catalog");
const content = JSON.stringify({ schema: 1, files }, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (fs.readFileSync(target, "utf8") !== content)
    throw Error("Test Registry drift: run node scripts/ci-test-registry.js");
  console.log("Test Registry synchronized: " + files.length + " files");
} else {
  fs.writeFileSync(target, content);
  console.log("Test Registry generated: " + files.length + " files");
}
