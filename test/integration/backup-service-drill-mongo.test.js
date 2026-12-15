"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const exec = require("node:util").promisify(require("node:child_process").execFile);
const mongoose = require("mongoose");
const escrow = require("../../scripts/recovery-escrow.cjs");
const project = path.resolve(__dirname, "../..");

test(
  "fresh service drill restores an encrypted point, verifies HTTPS and holds deliveries until deliberate release",
  { timeout: 360000, skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable MongoDB" },
  async t => {
    const uri = process.env.UI3_BACKUP_MONGO_URI;
    assert.equal(uri, "mongodb://127.0.0.1:37109/app_ci");
    assert.match(process.env.RELEASE_SHA, /^[a-f0-9]{40}$/);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "service-drill-"));
    const db = await mongoose.createConnection(uri).asPromise();
    t.after(async () => {
      for (const name of ["app_ci_dr_source", "app_ci_dr_target"]) await db.getClient().db(name).dropDatabase();
      await db.close();
      await fs.rm(root, { force: true, recursive: true });
    });
    const put = async (name, value) => {
      const file = path.join(root, name);
      await fs.writeFile(file, typeof value === "string" ? value : JSON.stringify(value), { mode: 0o600, flag: "wx" });
      return file;
    };
    const app = async name => {
      const folder = path.join(root, name);
      await fs.cp(project, folder, {
        recursive: true,
        filter: file => {
          const rel = path.relative(project, file);
          return (
            ![
              ".git",
              "node_modules",
              "backups",
              "addon-data",
              "public/uploads",
              "public/custom",
              "locales/runtime"
            ].some(p => rel === p || rel.startsWith(p + path.sep)) && !path.basename(file).startsWith(".env")
          );
        }
      });
      await fs.symlink(path.join(project, "node_modules"), path.join(folder, "node_modules"), "dir");
      return folder;
    };
    const run = async (cwd, env, args, tag) => {
      const result = await exec(process.execPath, args, { cwd, env, timeout: 180000, maxBuffer: 2 * 1024 ** 2 });
      const row = result.stdout.split("\n").find(line => line.startsWith(tag + " "));
      assert.ok(row, tag + " receipt missing");
      return JSON.parse(row.slice(tag.length + 1));
    };
    const base = {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      CACHE_DRIVER: "memory",
      APP_NAME: "Recovery Lab",
      APP_URL: "https://127.0.0.1",
      RELEASE_SHA: process.env.RELEASE_SHA,
      DR_FIXTURE_ROOT: root,
      R2_ENCRYPTED_FIXTURE: path.join(root, "remote.qit.enc")
    };
    const keys = {
      JWT_SECRET: crypto.randomBytes(48).toString("hex"),
      BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
      TOTP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex")
    };
    const source = await app("source");
    const helper = "test/helpers/recovery-service.cjs";
    const point = await run(
      source,
      { ...base, ...keys, MONGO_URI: uri + "_dr_source", BACKUP_ROOT: path.join(root, "source-backups") },
      [helper, "source"],
      "DR_POINT"
    );
    const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 3072 });
    const recipient = await put("recipient.pem", pair.publicKey.export({ type: "spki", format: "pem" }));
    const privateKey = await put("recipient-key.pem", pair.privateKey.export({ type: "pkcs8", format: "pem" }));
    const output = path.join(root, "sealed.json");
    escrow.seal({
      input: await put("source/environment.json", { environment: keys }),
      recipient,
      output,
      backupDigest: point.digest
    });
    // The recovery child gets no inherited operator credentials, access to the
    // original application directory or local copies of the source archives.
    const incidentAt = new Date().toISOString();
    await fs.rm(source, { recursive: true });
    await fs.rm(path.join(root, "source-backups"), { recursive: true });
    const target = await app("target");
    const directory = path.join(root, "opened");
    escrow.open({ input: output, privateKey, directory, backupDigest: point.digest });
    const env = {
      ...base,
      ...JSON.parse(await fs.readFile(path.join(directory, "environment.json"), "utf8")),
      MONGO_URI: uri + "_dr_target",
      BACKUP_ROOT: path.join(root, "target-backups"),
      R2_FIXTURE_BACKUP_ID: point.id,
      BACKUP_S3_ENDPOINT: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com",
      BACKUP_S3_PREFIX: "fixture/",
      BACKUP_S3_ACCESS_KEY: "fixture-access",
      BACKUP_S3_SECRET_KEY: "fixture-key",
      BACKUP_S3_BUCKET: "fixture-recovery",
      BACKUP_OFFSITE_ENABLED: "true"
    };
    const fixture = ["--require", "./test/helpers/r2-fresh-recovery-fixture.cjs"];
    const restored = await run(
      target,
      env,
      [
        ...fixture,
        "scripts/r2-fresh-recovery.cjs",
        "--backup-id",
        point.id,
        "--recovery-digest",
        point.digest,
        "--source-sha",
        env.RELEASE_SHA,
        "--incident-at",
        incidentAt,
        "--confirm",
        "FRESH_DATABASE_app_ci_dr_target"
      ],
      "R2_FRESH_RECOVERY"
    );
    assert.equal(restored.fullServiceRtoMs, null);
    const ca = path.join(root, "ca.pem");
    await exec("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      path.join(root, "tls.pem"),
      "-out",
      ca
    ]);
    const review = await run(target, env, [helper, "exercise"], "DR_CHECKS");
    const signer = crypto.generateKeyPairSync("ed25519");
    const acceptance = path.join(root, "acceptance.json");
    await exec(
      process.execPath,
      [
        "scripts/recovery-acceptance.cjs",
        await put("restore.json", restored),
        path.join(directory, "receipt.json"),
        await put("review.json", { ...review, backupId: point.id, recoveryDigest: point.digest }),
        await put("sign.pem", signer.privateKey.export({ type: "pkcs8", format: "pem" })),
        acceptance
      ],
      { cwd: target, env: base }
    );
    const accepted = await run(
      target,
      { ...env, DR_ACCEPTANCE_PUBLIC_KEY: signer.publicKey.export({ type: "spki", format: "der" }).toString("base64") },
      [...fixture, helper, "accept"],
      "DR_ACCEPTED"
    );
    assert.equal(accepted.source, "fixture");
    assert.equal(accepted.fullServiceRtoMs, Date.parse(review.acceptedAt) - Date.parse(incidentAt));
    assert.ok(accepted.rpoMs >= 0 && accepted.fullServiceRtoMs >= restored.dataFilesRtoMs);
    t.diagnostic("Isolated service drill (fixture) " + JSON.stringify(accepted));
  }
);
