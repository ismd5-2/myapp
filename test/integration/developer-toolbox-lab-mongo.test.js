"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const { ZipFile } = require("yazl");
const uri = process.env.TOOLBOX_LAB_MONGO_URI || "";
const isolated =
  /^mongodb:\/\/127\.0\.0\.1:37439\/quangit_toolbox_lab\?replicaSet=qit-toolbox-rs&directConnection=true$/.test(uri);

async function updateArchive(parsed) {
  const zip = new ZipFile();
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.once("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.once("error", reject);
  });
  for (const [name, content] of parsed.files) {
    if (name === "addon.json") {
      const manifest = JSON.parse(content.toString("utf8"));
      manifest.version = "2.6.1";
      zip.addBuffer(Buffer.from(JSON.stringify(manifest)), name);
    } else zip.addBuffer(content, name);
  }
  zip.end();
  return result;
}
test(
  "isolated Developer Toolbox install/update retains admin access and native runtime",
  {
    skip: !isolated && "requires dedicated disposable toolbox MongoDB",
    timeout: 90000
  },
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "toolbox-install-lab-"));
    const previous = process.env.ADDON_ROOT;
    process.env.ADDON_ROOT = root;
    const manager = require("../../services/addons/manager");
    const governance = require("../../services/addons/governance");
    const native = require("../../services/addons/native");
    const pkg = require("../../services/addons/package");
    const examples = require("../../services/addons/example");
    const Addon = require("../../models/Addon");
    const User = require("../../models/User");
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
      await mongoose.connection.dropDatabase();
      const actor = await User.create({
        name: "Toolbox Lab Operator",
        username: "toolbox_lab_operator",
        email: "toolbox-lab@example.invalid",
        role: "admin",
        passwordHash: "fixture-unused"
      });
      for (const archive of [await examples("developer-toolbox")]) {
        const parsed = await pkg.inspect(archive);
        await governance.approve(parsed, actor._id, { allowNative: true, label: "disposable toolbox QA" });
        const policy = await manager.inspect(archive.toString("base64"));
        const installed = await manager.install(
          {
            archive: archive.toString("base64"),
            digest: parsed.digest,
            capabilityApproval: policy.capabilityDiff.fingerprint
          },
          actor._id,
          { source: "isolated-lab-test" }
        );
        assert.equal(installed.manifest.version, "2.6.0");
        assert.equal(installed.manifest.display.assets.length, 34);
        await manager.access("developer-toolbox", "admin");
        await manager.enabled("developer-toolbox", true);
        const current = await Addon.findById("developer-toolbox").lean();
        assert.equal(current.enabled, true);
        assert.equal(current.access, "admin");
        const updated = await updateArchive(parsed);
        const next = await pkg.inspect(updated);
        await governance.approve(next, actor._id, { allowNative: true, label: "disposable toolbox QA update" });
        const nextPolicy = await manager.inspect(updated.toString("base64"));
        await manager.install(
          {
            archive: updated.toString("base64"),
            digest: next.digest,
            capabilityApproval: nextPolicy.capabilityDiff.fingerprint
          },
          actor._id,
          { source: "isolated-lab-test" }
        );
        const after = await Addon.findById("developer-toolbox").lean();
        assert.equal(after.manifest.version, "2.6.1");
        assert.equal(after.access, "admin");
        assert.equal(after.enabled, true);
        assert.equal(after.history.at(-1).manifest.version, "2.6.0");
        assert.ok(after.lastBackup);
        await fs.access(path.join(root, "backups", after.lastBackup));
        await fs.access(path.join(manager.directory(after._id, after.digest), "assets/p2-strength-data-a.js"));
        await manager.enabled("developer-toolbox", false);
      }
    } finally {
      await native.stop().catch(() => {});
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
      if (previous === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
