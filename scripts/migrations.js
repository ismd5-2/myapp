#!/usr/bin/env node
const mongoose = require("mongoose");
const migrations = require("../services/migrations");
(async () => {
  const [command = "list", id = ""] = process.argv.slice(2);
  const index = process.argv.indexOf("--confirm");
  const confirmation = index < 0 ? "" : process.argv[index + 1] || "";
  await mongoose.connect(process.env.MONGO_URI);
  let result;
  if (command === "list") result = await migrations.list();
  else if (command === "apply" && id) result = await migrations.applyOne(id, { confirmation });
  else if (command === "apply-pending") result = await migrations.applyPending();
  else if (command === "rollback") result = await migrations.rollbackLast({ confirmation });
  else throw new Error("Usage: node scripts/migrations.js list|apply ID|apply-pending|rollback [--confirm TEXT]");
  if (command !== "list")
    await require("../services/audit").record(null, {
      action: "migration.cli." + command,
      resource: "migration",
      target: id,
      metadata: { source: "operator_cli", confirmation: Boolean(confirmation) }
    });
  process.stdout.write(
    JSON.stringify(
      command === "list" ? result : { status: "completed", command, id: result?.id || result?.migrationId || id },
      null,
      2
    ) + "\n"
  );
})()
  .catch(error => {
    process.stderr.write(String(error.code || error.message || error) + "\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    migrations.stop();
    await mongoose.disconnect().catch(() => {});
  });
