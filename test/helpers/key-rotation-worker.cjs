"use strict";
const mongoose = require("mongoose"),
  rotation = require("../../services/keyRotation"),
  Run = require("../../models/KeyRotationRun");
async function main() {
  if (
    process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" ||
    process.env.NC_ROTATION_DB !== "app_ci_nc_key_resume"
  )
    throw Error("isolated_fixture_required");
  await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.NC_ROTATION_DB });
  let paused = false;
  if (process.env.NC_ROTATION_PAUSE === "1") {
    const update = Run.updateOne;
    Run.updateOne = async function (filter, change, options) {
      const result = await update.call(this, filter, change, options);
      if (!paused && change?.$inc?.processed === 1 && result.matchedCount === 1) {
        paused = true;
        process.send({ checkpoint: true });
        await new Promise(resolve => process.once("message", resolve));
      }
      return result;
    };
  }
  const req = {
    user: { _id: new mongoose.Types.ObjectId(process.env.NC_ROTATION_ACTOR), role: "admin" },
    get: () => "rotation child fixture"
  };
  if (process.env.NC_ROTATION_MODE === "execute")
    await rotation.execute(req, process.env.NC_ROTATION_RUN, { confirmed: true });
  else await rotation.pump();
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const row = await Run.findById(process.env.NC_ROTATION_RUN).lean();
    if (["completed", "cancelled", "partial"].includes(row.status)) {
      await rotation.stop();
      await mongoose.disconnect();
      process.send({ done: row.status }, () => process.exit(0));
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error("rotation_fixture_timeout");
}
main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
