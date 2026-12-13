"use strict";
const mongoose = require("mongoose");
const cluster = require("../services/realtimeCluster");
const { createWorker } = require("../services/vpsWorker");
const overview = require("../services/workerOverview");
let worker,
  heartbeat,
  presence,
  stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  if (worker) await overview.record("fleet", worker.workerActivity(), true);
  await worker?.stop();
  clearInterval(heartbeat);
  if (worker) await overview.finish();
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
  const tickPresence = () => {
    require("node:fs").writeFileSync("/tmp/quangit-fleet-worker.json", JSON.stringify({ at: Date.now() }), {
      mode: 0o600
    });
    if (!presence)
      presence = overview.record("fleet", worker.workerActivity(), stopping).finally(() => {
        presence = null;
      });
  };
  tickPresence();
  heartbeat = setInterval(tickPresence, 10000);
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
