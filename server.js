const { displayName } = require("./services/brand");
process.env.APP_NAME = displayName(process.env.APP_NAME);
const http = require("http");
const mongoose = require("mongoose");
const createApp = require("./app");
const services = require("./services");
const logger = require("./services/logger");
const env = require("./services/env");
const adminOperations = require("./services/adminOperations");
const automationRules = require("./services/automationRules");
const backupUploadJobs = require("./services/backupUploadJobs");
const databasePerformance = require("./services/databasePerformance");
const emailOutbox = require("./services/emailOutbox");
const supportDelivery = require("./services/support/delivery");
const eventDeliveries = require("./services/eventDeliveries");
const mcpAgents = require("./services/mcp/agents");
const keyRotation = require("./services/keyRotation");
const managementNodes = require("./services/managementNodes");
const operationalMonitor = require("./services/operationalMonitor");
const journalAlerts = require("./services/journalAlerts");
const repairDispatch = require("./services/repairDispatch");
const smtpHealth = require("./services/smtpHealth");
const systemUpdateEmails = require("./services/systemUpdateEmails");
const lifecycle = require("./services/nodeLifecycle");
const internalReadiness = require("./services/internalReadiness");
const urlBlocklist = require("./services/urlBlocklist");
const realtimeApps = require("./services/realtimeApps/runtime");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const MONGO_URI = process.env.MONGO_URI;
const preview = process.env.STAGING_SANDBOX === "true" && process.env.CODE_EDITOR_PREVIEW_SANDBOX === "true";
let server;
let readinessServer;
let shuttingDown = false;

async function bootstrap() {
  const startedAt = performance.now();
  const role = require("./services/runtimeIdentity").role();
  env.validate();
  const cacheState = await services.cache.init();
  logger.info("cache.initialized", {
    driver: cacheState.driver,
    redis: cacheState.distributed?.status,
    fallback: cacheState.fallback
  });
  // Redis pub/sub and MongoDB can connect independently after the cache is ready.
  const [realtimeState] = await Promise.all([
    services.realtimeCluster.init(),
    mongoose.connect(MONGO_URI, { monitorCommands: true })
  ]);
  logger.info("realtime.cluster_initialized", {
    driver: realtimeState.driver,
    status: realtimeState.status
  });
  databasePerformance.attach();
  logger.info("database.connected");

  // The trusted staging entrypoint applies migrations to a fresh preview database.
  // Verify their checksums on startup and reload without reacquiring the writer lease.
  await services.migrations.init({ autoApply: !preview });
  if (preview) logger.info("code_editor_preview.migrations_verified");
  await services.config.load();
  if (preview) return startPreviewWeb();
  await require("./services/addons/limits").init();
  await services.retention.init();
  await services.sloCapacity.init();
  await services.permissionEngine.init();
  await require("./services/mcp/downloadCache").start();
  require("./services/facebook/worker").start();
  require("./services/zaloBot/worker").start();
  require("./services/zaloBot/worker").telegram.start();
  require("./services/cloudflareManagerOperations").register();
  require("./services/codeEditorPreviewSetup").register();
  services.languageTranslation.init();
  if (role === "worker") {
    await services.systemTasks.init();
    await services.tasks.init({ runOnStart: true });
    automationRules.start();
    await services.jobQueue.init();
    eventDeliveries.start();
    await managementNodes.start();
    logger.info("worker.started", { role });
    return;
  }
  await require("./services/errorPages").initializeStatic();
  await services.featureFlags.init();
  // These touch separate collections. All must succeed before admitting any work.
  await Promise.all([services.trash.init(), services.dataTransfer.init()]);
  await services.securityDefense.init();
  await urlBlocklist.init();
  services.systemAlerts.start();
  emailOutbox.start();
  systemUpdateEmails.start();
  require("./services/releaseCenter").start();
  require("./services/packages/manager").start();
  await supportDelivery.start();
  operationalMonitor.start(() => server?.address()?.port);
  journalAlerts.start();
  await services.systemTasks.init();
  await services.tasks.init({ runOnStart: true });
  await services.webhooks.init();
  await services.jobQueue.init();
  await services.languageTranslation.reconcile();
  require("./services/egress/monitor").setup(services.notification, services.realtime);
  await services.cron.init();
  await services.androidAutomationTriggers.init();
  await services.androidAutomationBatches.init();
  await services.addons.init();

  connectWeb();
  if (process.env.NODE_ENV === "production") await require("./services/productionUpdate").start(services.realtime.io);
  services.cacheMonitoring.start();
  smtpHealth.start();
  keyRotation.start();
  mcpAgents.start();
  require("./services/mika/worker").start();
  repairDispatch.start();
  backupUploadJobs.start();
  require("./services/backupMaintenance").start();
  adminOperations.start();
  require("./services/codeEditorTools").attach(services.realtime.io);
  require("./services/codeEditor").rooms.attach(services.realtime.io);
  await services.databaseHealth.init();
  await services.moduleAutoRecovery.init();
  automationRules.start();
  eventDeliveries.start();
  await managementNodes.start();

  await listenWeb();
  logger.info("server.bootstrap_completed", { durationMs: Math.round(performance.now() - startedAt) });
  require("./services/analyticsJobs").start();
}

async function startPreviewWeb() {
  // Run the real web routes on the verified preview database without starting
  // production background queues and integrations.
  await services.permissionEngine.init();
  connectWeb();
  await listenWeb();
}

function connectWeb() {
  server = http.createServer(createApp());
  require("./services/httpServerTimeouts")(server);
  services.realtime.init(server);
}

async function listenWeb() {
  if (!preview) await realtimeApps.start(services.realtime);
  if (process.env.NODE_ENV === "production") readinessServer = await internalReadiness.listen(server);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, HOST, resolve);
  });
  if (!preview) void urlBlocklist.startNginxBootstrap();
  logger.info("server.started", { host: HOST, port: PORT, env: process.env.NODE_ENV || "development" });
}

let drainReporter;
function beginDrain() {
  if (lifecycle.isDraining()) return;
  lifecycle.beginDrain();
  services.jobQueue.stop();
  services.cacheMonitoring.stop();
  adminOperations.stop();
  systemUpdateEmails.stop();
  require("./services/releaseCenter").stop();
  databasePerformance.detach();
  require("./services/redisInspector").stop();
  services.cron.pause();
  services.tasks.reconcile.stop().catch(() => logger.warn("task_center.reconcile_stop_failed"));
  require("./services/backupMaintenance").stop();
  backupUploadJobs.stop().catch(() => logger.warn("backup.upload_stop_failed"));
  services.androidAutomationBatches.stop().catch(() => logger.warn("android.batch_stop_failed"));
  services.androidAutomationTriggers.stop().catch(() => logger.warn("android.automation.trigger_stop_failed"));
  services.webhooks.stop();
  services.moduleAutoRecovery.stop();
  automationRules.stop().catch(error => logger.warn("automation.stop_failed", { error }));
  eventDeliveries.stop().catch(error => logger.warn("event.delivery_stop_failed", { error }));
  operationalMonitor.stop();
  journalAlerts.stop();
  smtpHealth.stop();
  repairDispatch.stop().catch(() => logger.warn("repair.dispatch_stop_failed"));
  require("./services/mika/worker")
    .stop()
    .catch(() => logger.warn("mika.stop_failed"));
  require("./services/facebook/worker")
    .stop()
    .catch(() => logger.warn("facebook.stop_failed"));
  require("./services/zaloBot/worker")
    .stop()
    .catch(() => logger.warn("zalo.stop_failed"));
  require("./services/zaloBot/worker")
    .telegram.stop()
    .catch(() => logger.warn("telegram.stop_failed"));
  require("./services/mcp/downloadCache").stop();
  mcpAgents.stop().catch(() => logger.warn("mcp.agent_stop_failed"));
  keyRotation.stop().catch(() => logger.warn("keyring.stop_failed"));
  let outboxPending = true;
  emailOutbox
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
      const path = "/tmp/ismd5-node-drain.json";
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
    if (!preview) {
      await require("./services/analyticsJobs").stop();
      await automationRules.stop();
      await eventDeliveries.stop();
      await managementNodes.stop();
      await require("./services/backupMaintenance").stop();
      await backupUploadJobs.stop();
      services.jobQueue.stop();
      operationalMonitor.stop();
      journalAlerts.stop();
      smtpHealth.stop();
      await repairDispatch.stop().catch(() => logger.warn("repair.dispatch_stop_failed"));
      await require("./services/mika/worker").stop();
      await require("./services/facebook/worker")
        .stop()
        .catch(() => logger.warn("facebook.stop_failed"));
      await require("./services/zaloBot/worker")
        .stop()
        .catch(() => logger.warn("zalo.stop_failed"));
      await require("./services/zaloBot/worker")
        .telegram.stop()
        .catch(() => logger.warn("telegram.stop_failed"));
      await mcpAgents.stop().catch(() => logger.warn("mcp.agent_stop_failed"));
      await keyRotation.stop().catch(() => logger.warn("keyring.stop_failed"));
      await services.securityDefense.stop();
      await urlBlocklist.stop();
      await supportDelivery.stop();
      await systemUpdateEmails.stop();
      await require("./services/releaseCenter").stop();
      await emailOutbox.stop();
      await services.cron.stop?.();
      await require("./services/egress/monitor").shutdown();
      await services.androidAutomationBatches.stop();
      await services.androidAutomationTriggers.stop();
      services.databaseHealth.stop();
      services.sloCapacity.stop();
      services.moduleAutoRecovery.stop();
      services.webhooks.stop();
      await services.jobQueue.drain({ timeoutMs: 3000 });
      await require("./services/workerOverview").finish();
      await services.addons.stop();
      await require("./services/addonTimer").stop();
      await services.systemTasks.stop({ timeoutMs: 1000 });
      await services.tasks.stop();
    }
    realtimeApps.stop();
    services.realtime.close?.();
    if (readinessServer?.listening) await new Promise(resolve => readinessServer.close(resolve));
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await services.realtimeCluster.stop();
    if (!preview) {
      await services.apiManagement.flush();
      services.apiManagement.stop();
    }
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
