"use strict";
const mongoose = require("mongoose");
(async () => {
  if (process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci") throw Error("isolated Mongo required");
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_s5_triggers" });
  const manager = require("../../services/androidAutomationTriggerManager");
  try {
    process.send?.({ ready: true });
    await new Promise(resolve => process.once("message", resolve));
    await manager.tick();
    process.send?.({ done: true });
  } finally {
    await manager.stop();
    await mongoose.disconnect();
  }
})().catch(() => process.exit(1));
