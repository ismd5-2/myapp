const cache = require("../../services/cache");
const { createClient } = require("redis");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let counting;
async function main() {
  cache.configure("cc2-process", { ttlMs: 30000, maxEntries: 500 });
  await cache.init();
  process.send({ type: "ready", pid: process.pid });
  process.on("message", async ({ action, key, quantity = 1, waitMs = 20000 }) => {
    if (action !== "go") return;
    try {
      if (process.env.CC2_WORKER_OUTAGE !== "yes") {
        counting = createClient({ url: process.env.REDIS_URL });
        await counting.connect();
      }
      const producer = async () => {
        const count = counting ? await counting.incr(process.env.CC2_COUNT_KEY) : "local";
        process.send({ type: "producer", pid: process.pid, count });
        if (process.env.CC2_WORKER_HOLD === "yes") await new Promise(() => {});
        await sleep(180);
        return { producer: count };
      };
      const values = await Promise.all(
        Array.from({ length: quantity }, () =>
          cache.remember("cc2-process", key, producer, { distributed: true, distributedWaitMs: waitMs })
        )
      );
      process.send({ type: "done", pid: process.pid, values });
    } catch (error) {
      process.send({ type: "error", message: error.message, code: error.code });
    } finally {
      await cache.stop().catch(() => {});
      await counting?.quit().catch(() => {});
    }
  });
}
main().catch(err => {
  process.send?.({ type: "error", message: err.message });
  process.exit(1);
});
