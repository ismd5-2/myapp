const mongoose = require("mongoose");
const queue = require("../../services/jobQueue");
const tasks = require("../../services/systemTasks");
let releaseJob, task;
process.on("message", async command => {
  try {
    if (command === "release") releaseJob?.();
    if (command === "task") {
      task = await tasks.start({ kind: "r0-test", title: "Owned task" });
      process.send({ type: "task", id: task.id });
    }
    if (command === "complete-task") {
      try {
        await task.success();
        process.send({ type: "task-result", success: true });
      } catch (error) {
        process.send({ type: "task-result", error: error.message });
      }
    }
    if (command === "recover") {
      await queue.recoverExpired();
      await tasks.recoverExpired();
      process.send({ type: "recovered" });
    }
    if (command === "stop") {
      await queue.drain({ timeoutMs: 100 });
      await tasks.stop({ timeoutMs: 100 });
      await mongoose.disconnect();
      process.exit(0);
    }
  } catch (error) {
    process.send({ type: "error", error: error.message });
  }
});
(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  queue.register("r0.block", async (_payload, context) => {
    process.send({ type: "claimed", id: context.id, idempotencyKey: context.idempotencyKey });
    await new Promise(resolve => {
      releaseJob = resolve;
    });
    context.assertLease();
    return { done: true };
  });
  await tasks.init();
  await queue.init();
  process.send({ type: "ready" });
})().catch(error => {
  process.send({ type: "error", error: error.message });
  process.exit(1);
});
