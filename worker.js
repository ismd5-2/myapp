// The worker uses the same bootstrap and drain contract, without opening an HTTP port.
process.env.APP_PROCESS_ROLE = "worker";
const server = require("./server");
server.bootstrap().catch(error => {
  require("./services/logger").error("worker.startup_failed", { error });
  process.exit(1);
});
console.log("abc");
