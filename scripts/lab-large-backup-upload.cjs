"use strict";
/** Explicit disposable-lab integration exercise; never run against an installed application database. */
const fs = require("node:fs/promises"),
  sync = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  http = require("node:http"),
  zlib = require("node:zlib"),
  assert = require("node:assert/strict");
const { spawn, fork } = require("node:child_process"),
  { pipeline } = require("node:stream/promises");
const mongoose = require("mongoose"),
  root = path.resolve(__dirname, "..");
const run = async (command, args, options = {}) => {
  const child = spawn(command, args, { cwd: root, stdio: "ignore", ...options });
  await new Promise((yes, no) => {
    child.once("error", no);
    child.once("exit", code => (code === 0 ? yes() : no(Error(command + "_exit_" + code))));
  });
};
async function pack(directory, file, args = ["."]) {
  const child = spawn("tar", ["--format=gnu", "-cf", "-", "-C", directory, ...args], {
    stdio: ["ignore", "pipe", "inherit"]
  });
  await Promise.all([
    pipeline(child.stdout, zlib.createGzip({ level: 0 }), sync.createWriteStream(file, { flags: "wx", mode: 0o600 })),
    new Promise((yes, no) => child.once("exit", code => (code === 0 ? yes() : no(Error("tar_exit_" + code)))))
  ]);
}
let worker,
  port,
  requests = 0;
let workerMaxRssKiB = 0;
const token = crypto.randomBytes(32).toString("hex"),
  actor = crypto.randomBytes(12).toString("hex");
async function startWorker() {
  worker = fork(path.join(__dirname, "lab-large-backup-worker.cjs"), [], {
    env: { ...process.env, NC_LAB_TOKEN: token, NC_LAB_ACTOR: actor },
    stdio: ["ignore", "inherit", "inherit", "ipc"]
  });
  port = await new Promise((yes, no) => {
    worker.once("message", m => yes(m.port));
    worker.once("exit", () => no(Error("worker_start_failed")));
  });
}
async function stopWorker() {
  if (!worker) return;
  const p = worker;
  worker = null;
  await new Promise(resolve => {
    p.once("exit", resolve);
    p.kill("SIGTERM");
  });
}
function request(route, body, drop = false) {
  requests++;
  return new Promise((yes, no) => {
    const text = JSON.stringify(body),
      req = http.request(
        {
          host: "127.0.0.1",
          port,
          path: route,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(text),
            Authorization: "Bearer " + token,
            ...(drop ? { "X-Lab-Drop-Ack": "1" } : {})
          },
          timeout: 1800000
        },
        res => {
          let data = "";
          res.on("data", x => (data += x));
          res.on("end", () => {
            try {
              const value = JSON.parse(data);
              workerMaxRssKiB = Math.max(workerMaxRssKiB, value.labMetrics?.maxRssKiB || 0);
              res.statusCode === 200 ? yes(value.data) : no(Error(value.error));
            } catch (e) {
              no(e);
            }
          });
        }
      );
    req.on("error", no);
    req.on("timeout", () => req.destroy(Error("timeout")));
    req.end(text);
  });
}
async function main() {
  if (
    process.env.NC_LARGE_BACKUP_LAB !== "YES" ||
    process.env.MONGO_URI !== "mongodb://127.0.0.1:37187/app_ci_nc_large" ||
    !process.env.BACKUP_ROOT?.startsWith("/srv/quangit-ci/nc-large-data-")
  )
    throw Error("explicit_disposable_lab_required");
  const started = Date.now(),
    work = process.env.BACKUP_ROOT;
  await fs.mkdir(work, { recursive: false, mode: 0o700 });
  const snapshot = path.join(work, "source"),
    sourceArchive = path.join(work, "source.tar.gz"),
    bundle = path.join(work, "bundle.tar.gz");
  const stat = await fs.statfs(work);
  if (Number(stat.bavail) * Number(stat.bsize) < 24 * 1024 ** 3) throw Error("lab_disk_budget");
  process.env.TOTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
  process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
  await mongoose.connect(process.env.MONGO_URI);
  if ((await mongoose.connection.db.listCollections().toArray()).length) throw Error("lab_database_not_empty");
  await mongoose.connection.db.collection("nc_fixture").insertOne({
    marker: "large-transfer-fixture",
    encrypted: require("../services/secretCrypto").encrypt("only-a-lab-fixture")
  });
  await require("../services/config").load();
  await fs.mkdir(snapshot);
  const gitTar = path.join(work, "snapshot.tar");
  await run("git", ["archive", "--output", gitTar, "HEAD"]);
  await run("tar", ["-xf", gitTar, "-C", snapshot]);
  await fs.rm(gitTar);
  for (const excluded of [
    "backups",
    "node_modules",
    ".git",
    ".env",
    "public/uploads",
    "public/custom",
    "addon-data",
    "locales/runtime"
  ])
    await fs.rm(path.join(snapshot, excluded), { recursive: true, force: true });
  const payload = path.join(snapshot, "docs", "nc-large-body.bin");
  await fs.mkdir(path.dirname(payload), { recursive: true });
  const handle = await fs.open(payload, "wx", 0o600),
    block = Buffer.alloc(4 * 1024 ** 2),
    payloadBytes = 4 * 1024 ** 3 + 64 * 1024 ** 2;
  console.log("Generating real random payload", payloadBytes);
  try {
    for (let at = 0; at < payloadBytes; at += block.length) {
      crypto.randomFillSync(block);
      await handle.writeFile(block);
    }
  } finally {
    await handle.close();
  }
  await pack(snapshot, sourceArchive);
  await fs.rm(snapshot, { recursive: true, force: true });
  const backup = require("../services/backup");
  const item = await backup.create({
    pruneAfter: false,
    reason: "nc-real-large-lab",
    sourceArchive,
    application: {
      name: "Lab",
      version: require("../package.json").version,
      node: process.version,
      release: {
        releaseSha: process.env.RELEASE_SHA,
        coreVersion: require("../package.json").version,
        environment: "test",
        identity: "known"
      }
    }
  });
  await fs.rm(sourceArchive);
  await pack(work, bundle, [item.id]);
  await fs.rm(path.join(work, item.id), { recursive: true, force: true });
  const bytes = (await fs.stat(bundle)).size;
  assert.ok(bytes > 4 * 1024 ** 3);
  const sha256 = await backup.checksumFile(bundle);
  console.log("Transferring real HTTP payload", bytes);
  await startWorker();
  const upload = await request("/create", { bytes, sha256, scheme: "sha256" });
  const input = await fs.open(bundle, "r"),
    chunk = Buffer.alloc(512 * 1024);
  let offset = 0,
    restarted = false,
    lostAck = false,
    duplicates = 0;
  try {
    while (offset < bytes) {
      const { bytesRead } = await input.read(chunk, 0, chunk.length, offset),
        data = chunk.subarray(0, bytesRead).toString("base64");
      if (!restarted && offset > bytes / 4) {
        await stopWorker();
        await startWorker();
        const saved = await request("/status", { id: upload.id });
        assert.equal(saved.offset, offset);
        restarted = true;
        console.log("Worker restart resumed at", offset);
      }
      let result;
      if (!lostAck && offset > bytes / 2) {
        await assert.rejects(request("/chunk", { id: upload.id, offset, data }, true));
        result = await request("/status", { id: upload.id });
        assert.equal(result.offset, offset + bytesRead);
        lostAck = true;
        console.log("Lost acknowledgment reconciled at", result.offset);
      } else result = await request("/chunk", { id: upload.id, offset, data });
      if (offset === 0) {
        const duplicate = await request("/chunk", { id: upload.id, offset, data });
        assert.equal(duplicate.offset, result.offset);
        duplicates++;
      }
      offset = result.offset;
    }
  } finally {
    await input.close();
  }
  await fs.rm(bundle);
  console.log("Verifying imported content");
  const imported = await request("/finish", { id: upload.id });
  assert.equal(imported.id, item.id);
  const verified = await require("../services/backupVerification").verify(item.id);
  assert.equal(verified.success, true);
  assert.equal(verified.recoveryReady, true);
  assert.ok(verified.documents >= 1);
  assert.ok(restarted && lostAck);
  const report = {
    schema: 1,
    scope: "real-http-chunks-import-isolated-verification",
    bytes,
    payloadBytes,
    sha256,
    requests,
    restarted,
    lostAck,
    duplicates,
    durationMs: Date.now() - started,
    verified: verified.success,
    sourceVerified: verified.sourceArchive?.entries > 0,
    credentials: verified.credentials,
    fullAdminAuthentication: "covered-separately",
    gatewayExternalTransfer: "not-tested",
    serviceRecovery: "not-tested",
    parentMaxRssKiB: process.resourceUsage().maxRSS,
    workerMaxRssKiB,
    maxRssKiB: Math.max(process.resourceUsage().maxRSS, workerMaxRssKiB),
    implementationSha256: Object.fromEntries(
      await Promise.all(
        [
          "services/backup.js",
          "services/backupTransfer.js",
          "services/backupUploadPolicy.js",
          "services/backupVerification.js"
        ].map(async name => [
          name,
          crypto
            .createHash("sha256")
            .update(await fs.readFile(path.join(root, name)))
            .digest("hex")
        ])
      )
    ),
    checkedAt: new Date().toISOString()
  };
  await fs.writeFile(path.join(root, "docs", "NC_LARGE_UPLOAD_EVIDENCE.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
  await stopWorker();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await fs.rm(work, { recursive: true, force: true });
}
main().catch(async error => {
  console.error(error.stack);
  await stopWorker();
  await mongoose.disconnect();
  process.exitCode = 1;
});
