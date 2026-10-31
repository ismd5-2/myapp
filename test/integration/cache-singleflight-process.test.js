const test = require("node:test");
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createClient } = require("redis");

const url = process.env.CC2_REDIS_URL;
const worker = require.resolve("./cache-singleflight-worker.cjs");

function startWorker(env) {
  const child = fork(worker, [], { env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let stderr = "";
  child.stderr.on("data", chunk => {
    stderr += chunk.toString();
  });
  const awaitMessage = (type, timeoutMs = 25000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        clean();
        reject(new Error("Worker timed out: " + type + " " + stderr));
      }, timeoutMs);
      function onMessage(message) {
        if (message.type !== type && message.type !== "error") return;
        clean();
        if (message.type === "error") reject(new Error("Worker error: " + message.code + " " + message.message));
        else resolve(message);
      }
      function onExit(code, signal) {
        clean();
        reject(new Error("Worker exited: " + code + " " + signal + " " + stderr));
      }
      function clean() {
        clearTimeout(timer);
        child.off("message", onMessage);
        child.off("exit", onExit);
      }
      child.on("message", onMessage);
      child.on("exit", onExit);
    });
  return { child, awaitMessage };
}

test(
  "four separate Node processes collapse 1000 concurrent requests to one Redis producer",
  { skip: !url },
  async () => {
    const client = createClient({ url });
    await client.connect();
    const prefix = "cc2proc_" + process.pid + "_" + Date.now();
    const countKey = prefix + ":producer-count";
    const env = {
      ...process.env,
      CACHE_DRIVER: "redis",
      CACHE_DISTRIBUTED_SINGLEFLIGHT: "true",
      REDIS_URL: url,
      REDIS_PREFIX: prefix,
      CC2_COUNT_KEY: countKey
    };
    const workers = Array.from({ length: 4 }, () => startWorker(env));
    try {
      await Promise.all(workers.map(w => w.awaitMessage("ready")));
      const results = workers.map(w => w.awaitMessage("done"));
      for (const w of workers) w.child.send({ action: "go", key: "same-key", quantity: 250 });
      const done = await Promise.all(results);
      for (const group of done) {
        assert.equal(group.values.length, 250);
        for (const value of group.values) assert.deepEqual(value, { producer: 1 });
      }
      assert.equal(Number(await client.get(countKey)), 1);
    } finally {
      for (const w of workers) w.child.kill("SIGTERM");
      await client.quit();
    }
  }
);

test("killed producer can be recovered by another Node process after lease expiry", { skip: !url }, async () => {
  const prefix = "cc2crash_" + process.pid + "_" + Date.now();
  const client = createClient({ url });
  await client.connect();
  const key = prefix + ":count";
  const env = {
    ...process.env,
    CACHE_DRIVER: "redis",
    CACHE_DISTRIBUTED_SINGLEFLIGHT: "true",
    REDIS_URL: url,
    REDIS_PREFIX: prefix,
    CC2_COUNT_KEY: key
  };
  const owner = startWorker({ ...env, CC2_WORKER_HOLD: "yes" });
  let follower;
  try {
    await owner.awaitMessage("ready");
    const began = owner.awaitMessage("producer");
    owner.child.send({ action: "go", key: "crash-key" });
    assert.equal((await began).count, 1);
    owner.child.kill("SIGKILL");
    follower = startWorker(env);
    await follower.awaitMessage("ready");
    const done = follower.awaitMessage("done", 26000);
    follower.child.send({ action: "go", key: "crash-key", waitMs: 22000 });
    const outcome = await done;
    assert.deepEqual(outcome.values, [{ producer: 2 }]);
    assert.equal(Number(await client.get(key)), 2);
  } finally {
    owner.child.kill("SIGKILL");
    follower?.child.kill("SIGTERM");
    await client.quit();
  }
});
