"use strict";
const mongoose = require("mongoose");
async function main() {
  if (process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" || !/^[a-f0-9]{24}$/.test(process.argv[2] || ""))
    throw Error("isolated worker fixture required");
  process.env.VPS_NODE_ID = process.argv[2];
  process.env.RELEASE_SHA = process.argv[3];
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_two_node_dispatch" });
  const center = require("../../services/repairCenter"),
    Run = require("../../models/RepairRun");
  center.catalog = async () => ({ node: process.env.VPS_NODE_ID });
  center.preview = async (req, tool) => {
    const run = await Run.create({
      actor: req.user._id,
      tool,
      sourceSha: process.env.RELEASE_SHA,
      plan: { host: require("node:os").hostname(), blockers: [] },
      expiresAt: new Date(Date.now() + 300000)
    });
    return { id: String(run._id), sourceSha: run.sourceSha };
  };
  // An atomic synthetic effect records which process received execution. It never invokes host tools.
  center.execute = async (req, id) => {
    await mongoose.connection.db
      .collection("nc_dispatch_effects")
      .insertOne({ node: process.env.VPS_NODE_ID, runId: id, actor: req.user._id });
    return { executedOn: process.env.VPS_NODE_ID };
  };
  await require("../../services/repairDispatch").tick();
  await require("../../services/repairDispatch").stop();
  await mongoose.disconnect();
}
main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
