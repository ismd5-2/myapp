#!/usr/bin/env node
"use strict";
/** Disposable clean-host drill fixture; never accepts a production database. */
const fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict");
const mongoose = require("/app/node_modules/mongoose");
async function main() {
  assert.equal(process.env.RECOVERY_LAB_FIXTURE, "1");
  assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:37187/app_ci_nc_fresh_source");
  assert.equal(process.env.BACKUP_ROOT, "/fixture/backups");
  await mongoose.connect(process.env.MONGO_URI);
  for (const row of await mongoose.connection.db.listCollections().toArray())
    assert.equal(await mongoose.connection.db.collection(row.name).countDocuments(), 0, "fresh disposable DB required");
  const services = require("/app/services"),
    Config = require("/app/models/Config"),
    User = require("/app/models/User");
  await Config.create([
    { key: "setup_completed", type: "boolean", value: true },
    { key: "analytics_enabled", type: "boolean", value: false },
    { key: "single_login_session", type: "boolean", value: false },
    { key: "site_url", type: "string", value: "https://localhost:24443" },
    { key: "nc_dr_point", type: "string", value: "before-backup" },
    {
      key: "nc_dr_cipher",
      type: "string",
      value: require("/app/services/secretCrypto").encrypt("restored-credential-fixture")
    }
  ]);
  await services.config.load();
  await require("/app/services/addons/limits").init();
  const password = crypto.randomBytes(24).toString("base64url");
  const user = await User.create({
    username: "nc_recovered_admin",
    email: "nc-recovered@example.invalid",
    name: "Recovery Fixture",
    passwordHash: require("/app/node_modules/bcrypt").hashSync(password, 8),
    role: "admin",
    settings: { loginAlerts: false }
  });
  const archive = await require("/app/services/addons/example")("file-manager"),
    pkg = require("/app/services/addons/package"),
    parsed = await pkg.inspect(archive),
    manager = require("/app/services/addons/manager");
  await manager.install(
    {
      archive: archive.toString("base64"),
      digest: parsed.digest,
      capabilityApproval: require("/app/services/addons/governance").capabilityDiff(null, parsed.manifest).fingerprint
    },
    user._id
  );
  await manager.enabled("file-manager", true);
  const app = require("/app/app")(),
    server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const session = await services.auth.createSession(user, { get: () => "isolated recovery fixture", ip: "127.0.0.1" });
  const bytes = crypto.randomBytes(65537),
    response = await fetch("http://127.0.0.1:" + server.address().port + "/api/addons/file-manager/files/upload", {
      method: "POST",
      headers: {
        authorization: "Bearer " + session.token,
        "content-type": "application/octet-stream",
        "x-file-name": "restored-fixture.bin",
        "x-upload-id": crypto.randomUUID(),
        "x-file-bytes": String(bytes.length)
      },
      body: bytes
    });
  const result = await response.json();
  assert.equal(response.status, 201, JSON.stringify(result));
  await new Promise(resolve => server.close(resolve));
  await require("/app/models/CoreJob").create({
    name: "core.echo",
    payload: { message: "fresh-host-worker-fixture" },
    dedupeKey: "nc-fresh-worker",
    createdBy: user._id
  });
  const pointAt = new Date().toISOString(),
    backup = require("/app/services/backup"),
    point = await backup.create({ pruneAfter: false, reason: "isolated-fresh-host-drill" });
  const info = await backup.inspect(point.id);
  assert.equal(info.recoveryReady, true);
  assert.equal(info.provenance.trusted, true);
  const bundle = await backup.archive(point.id),
    output = "/fixture/export";
  await fs.mkdir(output, { recursive: true, mode: 0o700 });
  await fs.copyFile(bundle.path, path.join(output, "backup.tgz"));
  await fs.writeFile(
    path.join(output, "fixture-private.json"),
    JSON.stringify({
      username: user.username,
      password,
      userId: String(user._id),
      fileId: String(result.data._id),
      fileSha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      fileBytes: bytes.length
    }),
    { mode: 0o600 }
  );
  const receipt = {
    schema: 1,
    scope: "fresh-host-fixture-input",
    backupId: point.id,
    backupSha256: await backup.checksumFile(bundle.path),
    recoveryDigest: await backup.checksumFile(path.join(backup.BACKUP_ROOT, point.id, "recovery.json")),
    releaseSha: info.recovery.application.release.releaseSha,
    pointAt,
    exportedAt: new Date().toISOString(),
    addon: { id: "file-manager", version: parsed.manifest.version, digest: parsed.digest }
  };
  await fs.writeFile(path.join(output, "input-receipt.json"), JSON.stringify(receipt, null, 2), { mode: 0o600 });
  await services.config.set("nc_dr_point", "after-backup-must-not-survive", "string");
  process.stdout.write("RECOVERY_FIXTURE_EXPORTED " + JSON.stringify(receipt) + "\n");
  await mongoose.disconnect();
  process.exit(0);
}
main().catch(error => {
  console.error(error);
  process.exit(1);
});
