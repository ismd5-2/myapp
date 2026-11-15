const http = require("http");
const mongoose = require("mongoose");
const createApp = require("./app");
const services = require("./services");
const logger = require("./services/logger");
const env = require("./services/env");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const MONGO_URI = process.env.MONGO_URI;
let server;
let shuttingDown = false;

async function bootstrap() {
  const role = require("./services/runtimeIdentity").role();
  env.validate();
  const cacheState = await services.cache.init();
  logger.info("cache.initialized", {
    driver: cacheState.driver,
    redis: cacheState.distributed?.status,
    fallback: cacheState.fallback
  });
  const realtimeState = await services.realtimeCluster.init();
  logger.info("realtime.cluster_initialized", {
    driver: realtimeState.driver,
    status: realtimeState.status
  });
  await mongoose.connect(MONGO_URI, { monitorCommands: true });
  require("./services/databasePerformance").attach();
  logger.info("database.connected");

  await services.migrations.init({ autoApply: true });
  await services.config.load();
  await require("./services/addons/limits").init();
  await services.retention.init();
  await services.sloCapacity.init();
  await services.permissionEngine.init();
  if (role === "worker") {
    await services.systemTasks.init();
    require("./services/automationRules").start();
    await services.jobQueue.init();
    require("./services/eventDeliveries").start();
    await require("./services/managementNodes").start();
    logger.info("worker.started", { role });
    return;
  }
  await services.featureFlags.init();
  await services.trash.init();
  await services.dataTransfer.init();
  await services.securityDefense.init();
  services.systemAlerts.start();
  require("./services/emailOutbox").start();
  require("./services/operationalMonitor").start();
  await services.systemTasks.init();
  await services.webhooks.init();
  services.languageTranslation.init();
  await services.jobQueue.init();
  await services.cron.init();
  await services.androidAutomationTriggers.init();
  await services.androidAutomationBatches.init();
  await services.addons.init();

  const app = createApp();
  server = http.createServer(app);
  require("./services/httpServerTimeouts")(server);
  services.realtime.init(server);
  services.cacheMonitoring.start();
  require("./services/smtpHealth").start();
  require("./services/keyRotation").start();
  require("./services/repairDispatch").start();
  require("./services/backupUploadJobs").start();
  require("./services/adminOperations").start();
  require("./services/codeEditorTools").attach(services.realtime.io);
  await services.databaseHealth.init();
  await services.moduleAutoRecovery.init();
  require("./services/automationRules").start();
  require("./services/eventDeliveries").start();
  await require("./services/managementNodes").start();

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, HOST, resolve);
  });
  logger.info("server.started", { host: HOST, port: PORT, env: process.env.NODE_ENV || "development" });
}

let drainReporter;
function beginDrain() {
  const lifecycle = require("./services/nodeLifecycle");
  if (lifecycle.isDraining()) return;
  lifecycle.beginDrain();
  services.jobQueue.stop();
  services.cacheMonitoring.stop();
  require("./services/adminOperations").stop();
  require("./services/databasePerformance").detach();
  require("./services/redisInspector").stop();
  services.cron.pause();
  require("./services/backupUploadJobs")
    .stop()
    .catch(() => logger.warn("backup.upload_stop_failed"));
  services.androidAutomationBatches.stop().catch(() => logger.warn("android.batch_stop_failed"));
  services.androidAutomationTriggers.stop().catch(() => logger.warn("android.automation.trigger_stop_failed"));
  services.webhooks.stop();
  services.moduleAutoRecovery.stop();
  require("./services/automationRules")
    .stop()
    .catch(error => logger.warn("automation.stop_failed", { error }));
  require("./services/eventDeliveries")
    .stop()
    .catch(error => logger.warn("event.delivery_stop_failed", { error }));
  require("./services/operationalMonitor").stop();
  require("./services/smtpHealth").stop();
  require("./services/repairDispatch")
    .stop()
    .catch(() => logger.warn("repair.dispatch_stop_failed"));
  require("./services/keyRotation")
    .stop()
    .catch(() => logger.warn("keyring.stop_failed"));
  let outboxPending = true;
  require("./services/emailOutbox")
    .stop()
    .then(() => {
      outboxPending = false;
    })
    .catch(error => logger.warn("node.drain_outbox", { error }));
  const fs = require("node:fs");
  const report = () => {
    const counts = {
      http: lifecycle.active(),
      jobs: services.jobQueue.health().active,
      cron: services.cron.active(),
      addons: require("./services/addonTimer").active(),
      background: require("./services/backgroundWrites").active(),
      outbox: Number(outboxPending)
    };
    try {
      const path = "/tmp/quangit-node-drain.json";
      fs.writeFileSync(
        path + ".tmp",
        JSON.stringify({
          pid: process.pid,
          sha: process.env.RELEASE_SHA,
          draining: true,
          complete: Object.values(counts).every(x => x === 0),
          counts,
          at: Date.now()
        }),
        { mode: 0o600 }
      );
      fs.renameSync(path + ".tmp", path);
    } catch (error) {
      logger.warn("node.drain_report_failed", { error });
    }
  };
  report();
  drainReporter = setInterval(report, 500);
  drainReporter.unref();
  for (const socket of services.realtime.io?.sockets.sockets.values() || []) socket.conn.close();
  logger.info("node.draining");
}

async function shutdown(signal) {
  beginDrain();
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("server.shutdown_started", { signal });

  const forceTimer = setTimeout(() => {
    logger.error("server.shutdown_timeout", { alert: true });
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  try {
    services.migrations.stop();
    await require("./services/automationRules").stop();
    await require("./services/eventDeliveries").stop();
    await require("./services/managementNodes").stop();
    await require("./services/backupUploadJobs").stop();
    services.jobQueue.stop();
    require("./services/operationalMonitor").stop();
    require("./services/smtpHealth").stop();
    await require("./services/repairDispatch")
      .stop()
      .catch(() => logger.warn("repair.dispatch_stop_failed"));
    await require("./services/keyRotation")
      .stop()
      .catch(() => logger.warn("keyring.stop_failed"));
    await services.securityDefense.stop();
    await require("./services/emailOutbox").stop();
    await services.cron.stop?.();
    await services.androidAutomationBatches.stop();
    await services.androidAutomationTriggers.stop();
    services.databaseHealth.stop();
    services.sloCapacity.stop();
    services.moduleAutoRecovery.stop();
    services.webhooks.stop();
    await services.jobQueue.drain({ timeoutMs: 3000 });
    await services.addons.stop();
    await require("./services/addonTimer").stop();
    await services.systemTasks.stop({ timeoutMs: 1000 });
    services.realtime.close?.();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await services.realtimeCluster.stop();
    await services.apiManagement.flush();
    services.apiManagement.stop();
    await services.cache.stop();
    await mongoose.disconnect();
    await require("./instrumentation").shutdown();
    logger.info("server.shutdown_complete");
    clearTimeout(forceTimer);
    process.exit(0);
  } catch (error) {
    logger.error("server.shutdown_failed", { error, alert: true });
    process.exit(1);
  }
}

process.on("SIGUSR2", beginDrain);
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", error => logger.error("process.unhandled_rejection", { error, alert: true }));
process.on("uncaughtException", error => {
  logger.error("process.uncaught_exception", { error, alert: true });
  shutdown("uncaughtException");
});

if (require.main === module) {
  bootstrap().catch(error => {
    logger.error("server.startup_failed", { error, alert: true });
    process.exit(1);
  });
}

module.exports = { bootstrap, shutdown, beginDrain };
