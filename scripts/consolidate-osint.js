/** Consolidate only OSINT packages; keep legacy data and uninstall backups for rollback. */
const mongoose = require("mongoose");
const TOOLS = ["sherlock", "spiderfoot", "epieos", "theharvester", "amass"];
async function consolidate({ manager, examples, Addon, UserAddon, actor = null }) {
  const db = mongoose.connection;
  const checkpoints = db.collection("addon_osint_migration");
  const existing = await Addon.find({ _id: { $not: /^osint(?:-|$)/ } })
    .select("_id digest enabled")
    .sort({ _id: 1 })
    .lean();
  for (const tool of TOOLS) {
    const legacy = db.collection("addon_osint-" + tool + "_scan");
    if (await legacy.countDocuments({ status: { $in: ["queued", "running"] } }))
      throw new Error("OSINT migration requires idle legacy scans: " + tool);
  }
  if (!(await Addon.findById("osint"))) {
    const archive = (await examples("osint")).toString("base64");
    const inspected = await manager.inspect(archive);
    await manager.install({ archive, digest: inspected.digest }, actor, { source: "library" });
  }
  for (const tool of TOOLS) {
    const id = "osint-" + tool;
    const installed = await Addon.findById(id).lean();
    if (installed?.enabled) await manager.enabled(id, false);
    if (!(await checkpoints.findOne({ _id: tool }))) {
      for (const name of ["settings", "scan"]) {
        const source = db.collection("addon_" + id + "_" + name);
        const target = db.collection("addon_osint_" + tool + "_" + name);
        for await (const doc of source.find()) {
          if (name === "scan" && ["queued", "running"].includes(doc.status))
            throw new Error("A legacy scan started during migration; retry after shutdown");
          await target.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
          const copied = await target.findOne({ _id: doc._id });
          for (const key of Object.keys(doc))
            if (JSON.stringify(copied[key]) !== JSON.stringify(doc[key])) throw new Error("OSINT migration conflict");
        }
      }
      await checkpoints.updateOne({ _id: tool }, { $set: { copiedAt: new Date() } }, { upsert: true });
    }
    const enabledPins = await UserAddon.find({ addon: id, enabled: true }).select("user").lean();
    for (const pin of enabledPins)
      await UserAddon.updateOne(
        { user: pin.user, addon: "osint" },
        { $setOnInsert: { enabled: true } },
        { upsert: true }
      );
  }
  await manager.enabled("osint", true);
  for (const tool of TOOLS) {
    const id = "osint-" + tool;
    if (await Addon.findById(id)) await manager.uninstall(id, { deleteData: false, confirmation: id });
  }
  const after = await Addon.find({ _id: { $not: /^osint(?:-|$)/ } })
    .select("_id digest enabled")
    .sort({ _id: 1 })
    .lean();
  if (JSON.stringify(existing) !== JSON.stringify(after)) throw new Error("Unrelated addon inventory changed");
  return { tools: TOOLS.length, preservedAddons: existing.length };
}
module.exports = consolidate;
if (require.main === module) {
  (async () => {
    const sha = process.argv[process.argv.indexOf("--sha") + 1];
    if (!/^[a-f0-9]{40}$/.test(sha || "") || process.env.RELEASE_SHA !== sha)
      throw new Error("Requires --sha matching the running verified release");
    await mongoose.connect(process.env.MONGO_URI);
    const result = await consolidate({
      manager: require("../services/addons/manager"),
      examples: require("../services/addons/example"),
      Addon: require("../models/Addon"),
      UserAddon: require("../models/UserAddon")
    });
    console.log("OSINT consolidation PASS", result);
    await require("../services/addons/native").stop();
    await mongoose.disconnect();
  })()
    .then(() => process.exit(0))
    .catch(error => {
      console.error(error.i18nKey || error.message);
      process.exit(1);
    });
}
