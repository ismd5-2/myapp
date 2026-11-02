"use strict";
const mongoose = require("mongoose");
const cluster = require("../services/realtimeCluster");
const { createWorker } = require("../services/vpsWorker");
let worker,
  stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await worker?.stop();
  await cluster.stop();
  await mongoose.disconnect();
  process.exit(0);
}
async function start() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  await Promise.all([
    require("../models/VpsNode").init(),
    require("../models/VpsCluster").init(),
    require("../models/VpsOperation").init(),
    require("../models/VpsEvent").init()
  ]);
  await cluster.init({ onMessage: () => {} });
  worker = createWorker();
  const heartbeat = setInterval(
    () =>
      require("node:fs").writeFileSync("/tmp/quangit-fleet-worker.json", JSON.stringify({ at: Date.now() }), {
        mode: 0o600
      }),
    10000
  );
  heartbeat.unref();
  while (!stopping) {
    await worker.tick();
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
start().catch(error => {
  console.error(JSON.stringify({ code: "vps_worker_failed", type: error.name }));
  process.exit(1);
});
