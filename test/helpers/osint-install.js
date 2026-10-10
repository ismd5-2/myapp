/** Actual ZIP install/migration lifecycle; disposable Mongo only. */
const mongoose = require("mongoose");
const assert = require("node:assert/strict");
async function main() {
  const uri = process.env.OSINT_TEST_MONGO_URI || "";
  if (!uri.endsWith("/osint_install_test")) throw new Error("Requires disposable install DB");
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const manager = require("../../services/addons/manager"),
    examples = require("../../services/addons/example"),
    Addon = require("../../models/Addon"),
    UserAddon = require("../../models/UserAddon");
  const owner = new mongoose.Types.ObjectId();
  for (const tool of ["sherlock", "spiderfoot", "epieos", "theharvester", "amass"]) {
    const id = "osint-" + tool,
      archive = (await examples(id)).toString("base64"),
      digest = (await manager.inspect(archive)).digest;
    await manager.install({ archive, digest }, null, { source: "library" });
    await manager.enabled(id, true);
    await mongoose
      .model(id + ":Settings")
      .create({ _id: "worker", token: require("../../services/secretCrypto").encrypt("test-key") });
    await mongoose
      .model(id + ":Scan")
      .create({ owner: String(owner), target: tool, kind: "domain", status: "completed", result: { entries: [tool] } });
    await UserAddon.create({ user: owner, addon: id, enabled: true });
  }
  const deps = { manager, examples, Addon, UserAddon };
  await require("../../scripts/consolidate-osint")(deps);
  assert.equal(await Addon.countDocuments(), 1);
  assert.equal((await Addon.findById("osint")).enabled, true);
  for (const tool of ["sherlock", "spiderfoot", "epieos", "theharvester", "amass"]) {
    assert.equal(await mongoose.model("osint:" + tool + "_Scan").countDocuments({ owner: String(owner) }), 1);
    assert.equal(
      require("../../services/secretCrypto").decrypt(
        (
          await mongoose
            .model("osint:" + tool + "_Settings")
            .findById("worker")
            .select("+token")
        ).token
      ),
      "test-key"
    );
  }
  assert.equal(await UserAddon.countDocuments({ user: owner, addon: "osint", enabled: true }), 1);
  await require("../../scripts/consolidate-osint")(deps);
  console.log("Real manager five ZIPs to one OSINT: encrypted settings/history/menu/checkpoints PASS");
  await require("../../services/addons/native").stop();
  await mongoose.disconnect();
}
main()
  .then(() => process.exit(0))
  .catch(error => {
    console.error(error.i18nKey || error.stack);
    process.exit(1);
  });
