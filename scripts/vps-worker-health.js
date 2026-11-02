"use strict";
const fs = require("node:fs");
try {
  const value = JSON.parse(fs.readFileSync("/tmp/quangit-fleet-worker.json", "utf8"));
  process.exit(Date.now() - value.at < 45000 ? 0 : 1);
} catch {
  process.exit(1);
}
