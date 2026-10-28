"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const mongoose = require("mongoose");
const uri = process.env.QUANGIT_AUDIT_MONGO_URI;
test(
  "audited addon upgrades preserve owner data, enabled state, access and rollback history",
  { skip: !uri && "requires disposable audit Mongo", timeout: 90000 },
  async () => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37429\/quangit_audit\?replicaSet=audit-rs&directConnection=true$/);
    const previousRoot = process.env.ADDON_ROOT,
      previousSha = process.env.RELEASE_SHA;
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "audit-upgrade-"));
    process.env.ADDON_ROOT = directory;
    process.env.RELEASE_SHA = "d".repeat(40);
    await mongoose.connect(uri);
    const manager = require("../../services/addons/manager"),
      pkg = require("../../services/addons/package"),
      governance = require("../../services/addons/governance"),
      example = require("../../services/addons/example"),
      Addon = require("../../models/Addon"),
      Data = require("../../models/AddonData"),
      User = require("../../models/User");
    try {
      await mongoose.connection.dropDatabase();
      const actor = await User.create({
        name: "Audit Operator",
        username: "audit_release",
        email: "release@example.invalid",
        role: "admin",
        passwordHash: "fixture-unused"
      });
      const originals = { "file-manager": "1.3.1", "website-inspector": "2.0.1" };
      for (const [id, version] of Object.entries(originals)) {
        const current = await pkg.inspect(await example(id));
        const zip = new (require("yazl").ZipFile)(),
          pieces = [];
        const ready = new Promise((resolve, reject) => {
          zip.outputStream.on("data", b => pieces.push(b));
          zip.outputStream.once("end", () => resolve(Buffer.concat(pieces)));
          zip.outputStream.once("error", reject);
        });
        const manifest = JSON.parse(current.files.get("addon.json").toString());
        manifest.version = version;
        for (const [name, content] of current.files)
          zip.addBuffer(name === "addon.json" ? Buffer.from(JSON.stringify(manifest)) : content, name);
        zip.end();
        const archive = await ready,
          old = await pkg.inspect(archive);
        await governance.approve(old, actor._id, { allowNative: true, label: "isolated upgrade fixture" });
        await manager.install(
          {
            archive: archive.toString("base64"),
            digest: old.digest,
            capabilityApproval: governance.capabilityDiff(null, old.manifest).fingerprint
          },
          actor._id
        );
        await manager.access(id, "admin");
        await manager.enabled(id, true);
        await Data.create({
          _id: id + ":" + actor._id,
          addon: id,
          owner: String(actor._id),
          values: { fixture: "preserved" },
          revision: 7
        });
      }
      const File = mongoose.model("file-manager:ManagedFile");
      const file = await File.create({
        owner: actor._id,
        name: "audit.txt",
        kind: "file",
        folder: "",
        mime: "text/plain",
        bytes: 9,
        data: Buffer.from("preserved")
      });
      const release = require("../../scripts/quangit-audit-addons");
      await assert.rejects(release.apply("e".repeat(40), actor), /Release mismatch/);
      await assert.rejects(release.apply(process.env.RELEASE_SHA, { role: "user" }), /administrator/);
      const result = await release.apply(process.env.RELEASE_SHA);
      assert.deepEqual(
        result.map(x => x.status),
        ["upgraded", "upgraded"]
      );
      for (const id of Object.keys(originals)) {
        const installed = await Addon.findById(id).lean();
        assert.equal(installed.enabled, true);
        assert.equal(installed.access, "admin");
        assert.equal(String(installed.installedBy), String(actor._id));
        assert.equal(installed.history.at(-1).manifest.version, originals[id]);
        assert.ok(installed.lastBackup);
        await fs.access(path.join(directory, "backups", installed.lastBackup));
        const data = await Data.findById(id + ":" + actor._id).lean();
        assert.deepEqual(data.values, { fixture: "preserved" });
        assert.equal(data.revision, 7);
      }
      assert.equal((await File.findById(file._id).select("+data")).data.toString(), "preserved");
      const audit = await require("../../models/AuditLog").findOne({ action: "addon.audit-upgrade.requested" }).lean();
      assert.equal(audit.actor, null);
      assert.equal(audit.metadata.operator, "host-release");
      assert.deepEqual(
        (await release.apply(process.env.RELEASE_SHA, actor)).map(x => x.status),
        ["current", "current"]
      );
    } finally {
      for (const id of Object.keys({ "file-manager": 1, "website-inspector": 1 }))
        await require("../../services/addons/native").unload(id);
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
      if (previousRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previousRoot;
      if (previousSha === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = previousSha;
    }
  }
);
