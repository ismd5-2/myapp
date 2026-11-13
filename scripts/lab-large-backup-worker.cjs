"use strict";
const http = require("node:http"),
  mongoose = require("mongoose");
const transfer = require("../services/backupTransfer");
let server;
async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  await require("../services/config").load();
  server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + process.env.NC_LAB_TOKEN) {
      res.writeHead(403).end();
      return;
    }
    try {
      let body = "";
      for await (const part of req) {
        body += part;
        if (body.length > 1100000) throw Error("body_limit");
      }
      const input = body ? JSON.parse(body) : {};
      let result;
      if (req.url === "/create") result = await transfer.create(input, process.env.NC_LAB_ACTOR);
      else if (req.url === "/status") result = await transfer.status(input.id, process.env.NC_LAB_ACTOR);
      else if (req.url === "/chunk") result = await transfer.append(input.id, process.env.NC_LAB_ACTOR, input);
      else if (req.url === "/finish") result = await transfer.finish(input.id, process.env.NC_LAB_ACTOR);
      else throw Error("route");
      if (req.headers["x-lab-drop-ack"] === "1") {
        res.destroy();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ data: result, labMetrics: { maxRssKiB: process.resourceUsage().maxRSS } }));
    } catch (e) {
      res
        .writeHead(e.statusCode || 500, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: e.i18nKey || e.message }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  process.send?.({ port: server.address().port });
}
process.on("SIGTERM", async () => {
  server?.close();
  await mongoose.disconnect();
  process.exit(0);
});
main().catch(e => {
  console.error(e.message);
  process.exit(1);
});
