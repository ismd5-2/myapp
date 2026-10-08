#!/usr/bin/env node
// Inventory and isolated drills only; this CLI never applies a production restore.
const mongoose = require("mongoose");
const services = require("../services");

async function main() {
  const [command = "report", ...args] = process.argv.slice(2);
  if (!["report", "drill"].includes(command)) throw new Error("Use report or drill");
  const read = name => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : "";
  };
  const source = read("--source") || "local";
  if (!["local", "offsite"].includes(source)) throw new Error("Invalid source");
  await mongoose.connect(process.env.MONGO_URI);
  await services.config.load();
  const result =
    command === "report"
      ? await services.disasterRecovery.status()
      : await services.disasterRecovery.drill({ source, backupId: read("--id") || "", scheduled: true });
  console.log(JSON.stringify(result, null, 2));
}
main()
  .catch(error => {
    console.error("Recovery operations failed: " + error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await require("../services/realtimeCluster")
      .stop()
      .catch(() => {});
    await services.cache.stop().catch(() => {});
    await mongoose.disconnect().catch(() => {});
  });
