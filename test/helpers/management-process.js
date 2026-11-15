const mongoose = require("mongoose");
const queue = require("../../services/jobQueue");
queue.register("management.witness", async (payload, context) => {
  context.assertLease();
  await mongoose.connection.db
    .collection("managementwitnesses")
    .updateOne({ _id: context.idempotencyKey }, { $setOnInsert: { effects: 1 } }, { upsert: true });
  if (process.env.QIT_TEST_CRASH_AFTER_EFFECT === "true") process.kill(process.pid, "SIGKILL");
  return { effectKey: context.idempotencyKey };
});
require("../../server")
  .bootstrap()
  .then(() => process.send?.({ ready: true, instanceId: require("../../services/runtimeIdentity").instanceId }))
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
