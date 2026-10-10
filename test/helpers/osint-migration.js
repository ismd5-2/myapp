/** Real Mongo migration regression with disposable metadata and legacy collections. */
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const consolidate = require("../../scripts/consolidate-osint");
const secrets = require("../../services/secretCrypto");
async function main() {
  const uri = process.env.OSINT_TEST_MONGO_URI || "";
  if (!uri.endsWith("/osint_migration_test")) throw new Error("Requires disposable migration DB");
  await mongoose.connect(uri);
  const Addon = mongoose.model(
    "MigrationAddon",
    new mongoose.Schema({ _id: String, enabled: Boolean, digest: String })
  );
  const UserAddon = mongoose.model(
    "MigrationPin",
    new mongoose.Schema({ user: String, addon: String, enabled: Boolean })
  );
  const tools = ["sherlock", "spiderfoot", "epieos", "theharvester", "amass"];
  const scanId = new mongoose.Types.ObjectId();
  const owner = String(new mongoose.Types.ObjectId());
  const key = secrets.encrypt("migration-secret");
  for (const tool of tools) {
    await Addon.create({ _id: "osint-" + tool, enabled: true, digest: tool });
    await mongoose.connection
      .collection("addon_osint-" + tool + "_settings")
      .insertOne({ _id: "worker", token: key, endpoint: tool });
    await mongoose.connection.collection("addon_osint-" + tool + "_scan").insertOne({
      _id: scanId,
      owner,
      target: tool,
      kind: "domain",
      status: "completed",
      result: { entries: [tool] },
      createdAt: new Date()
    });
    await UserAddon.create({ user: owner, addon: "osint-" + tool, enabled: true });
  }
  await UserAddon.create({ user: "disabled-user", addon: "osint-sherlock", enabled: false });
  await Addon.create({ _id: "personal-notes", enabled: true, digest: "unchanged" });
  const manager = {
    inspect: async () => ({ digest: "bundle" }),
    install: async () => Addon.create({ _id: "osint", digest: "bundle", enabled: false }),
    enabled: async (id, value) => Addon.updateOne({ _id: id }, { $set: { enabled: value } }),
    uninstall: async (id, options) => {
      assert.equal(options.deleteData, false);
      assert.equal((await Addon.findById(id)).enabled, false);
      await Addon.deleteOne({ _id: id });
      await UserAddon.deleteMany({ addon: id });
    }
  };
  const deps = { manager, examples: async () => Buffer.from("test"), Addon, UserAddon };
  const source = mongoose.connection.collection("addon_osint-sherlock_scan");
  await source.updateOne({ _id: scanId }, { $set: { status: "running" } });
  await assert.rejects(consolidate(deps), /idle/);
  assert.equal(await Addon.countDocuments(), 6);
  await source.updateOne({ _id: scanId }, { $set: { status: "completed" } });
  const result = await consolidate(deps);
  assert.equal(result.preservedAddons, 1);
  assert.equal(await Addon.countDocuments(), 2);
  for (const tool of tools) {
    const settings = await mongoose.connection
      .collection("addon_osint_" + tool + "_settings")
      .findOne({ _id: "worker" });
    assert.equal(settings.token, key);
    assert.equal(secrets.decrypt(settings.token), "migration-secret");
    const scan = await mongoose.connection.collection("addon_osint_" + tool + "_scan").findOne({ _id: scanId });
    assert.equal(scan.owner, owner);
    assert.equal(scan.target, tool);
    assert.deepEqual(scan.result.entries, [tool]);
    assert.equal(await mongoose.connection.collection("addon_osint-" + tool + "_scan").countDocuments(), 1);
  }
  assert.equal(await UserAddon.countDocuments({ user: owner, addon: "osint", enabled: true }), 1);
  assert.equal(await UserAddon.countDocuments({ user: "disabled-user", addon: "osint" }), 0);
  await mongoose.connection.collection("addon_osint_sherlock_scan").deleteOne({ _id: scanId });
  await consolidate(deps);
  assert.equal(await mongoose.connection.collection("addon_osint_sherlock_scan").countDocuments(), 0);
  assert.equal((await Addon.findById("personal-notes")).digest, "unchanged");
  console.log(
    "OSINT migration encrypted settings, owners, five tool histories, menu, originals and resumable idempotence PASS"
  );
  await mongoose.disconnect();
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
