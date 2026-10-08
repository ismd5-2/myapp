const mongoose = require("mongoose");
const migrations = require(process.argv[2]);
(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  process.on("message", async message => {
    if (message === "release") return;
    try {
      let result;
      if (message.command === "init") result = await migrations.init({ waitMs: message.waitMs ?? 3000 });
      if (message.command === "apply")
        result = await migrations.applyOne(message.id, { confirmation: message.confirmation });
      if (message.command === "rollback")
        result = await migrations.rollbackLast({ confirmation: message.confirmation });
      if (message.command === "stop") {
        migrations.stop();
        await mongoose.disconnect();
        process.exit(0);
      }
      process.send({ type: "result", request: message.request, ready: migrations.readiness(), result });
    } catch (error) {
      process.send({ type: "error", request: message.request, code: error.code, message: error.message });
    }
  });
  process.send({ type: "ready" });
})().catch(error => {
  process.send({ type: "error", message: error.message });
  process.exit(1);
});
