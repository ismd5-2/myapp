const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const mongoose = require("mongoose");
const uri = process.env.MONGO_URI || "";
test(
  "production bootstrap auto-applies the unchanged incident indexes and reaches HTTP readiness",
  {
    timeout: 90000,
    skip: uri !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci MongoDB"
  },
  async () => {
    const dbName = "app_ci_incident_startup_" + crypto.randomBytes(8).toString("hex");
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    await mongoose.connect(uri, { dbName });
    let child;
    let log = "";
    try {
      const db = mongoose.connection.db;
      await db.collection("configs").insertMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "smtp_host", value: "", type: "string" }
      ]);
      const legacy = { fingerprint: "preserved-incident", title: "Existing incident", status: "open", count: 7 };
      await db.collection("incidents").insertOne(legacy);
      child = spawn(process.execPath, ["server.js"], {
        cwd: path.resolve(__dirname, "../.."),
        env: {
          ...process.env,
          NODE_ENV: "production",
          MONGO_URI: uri.replace(/app_ci$/, dbName),
          HOST: "127.0.0.1",
          PORT: String(port),
          APP_NAME: "Incident startup fixture",
          APP_URL: "http://127.0.0.1:" + port,
          JWT_SECRET: crypto.randomBytes(32).toString("hex"),
          TOTP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
          RELEASE_SHA: "a".repeat(40),
          CACHE_DRIVER: "memory",
          REALTIME_DRIVER: "memory",
          RATE_LIMIT_STORE: "memory",
          REDIS_URL: "",
          SMTP_HOST: "",
          UPDATE_SSH_KEY_PATH: "/nonexistent-incident-startup-fixture"
        },
        stdio: ["ignore", "pipe", "pipe"]
      });
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", data => {
          log = (log + data).slice(-16000);
        });
      let ready;
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        assert.equal(child.exitCode, null, "bootstrap exited before readiness: " + log);
        try {
          const response = await fetch("http://127.0.0.1:" + port + "/api/system/ready", {
            signal: AbortSignal.timeout(1000)
          });
          const value = await response.json();
          if (response.ok && value.ready) {
            ready = value;
            break;
          }
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(ready?.ready, true, "production bootstrap did not become ready: " + log);
      assert.equal(ready.release.releaseSha, "a".repeat(40));
      const record = await db.collection("coremigrations").findOne({ migrationId: "20261112_001_incident_center" });
      assert.equal(record?.status, "applied");
      assert.equal(record.compatibility, "backward-compatible");
      assert.equal((await db.collection("incidents").findOne({ fingerprint: legacy.fingerprint })).count, 7);
      for (const name of ["incidentevents", "incidentattempts"]) {
        const indexes = await db.collection(name).indexes();
        assert.ok(
          indexes.some(index => index.expireAfterSeconds === 0),
          name + " retention index"
        );
      }
      assert.equal(await db.collection("coremigrations").countDocuments({ status: { $ne: "applied" } }), 0);
    } finally {
      if (child && child.exitCode === null) {
        const closed = once(child, "exit");
        child.kill("SIGTERM");
        const force = setTimeout(() => child.kill("SIGKILL"), 10000);
        await closed;
        clearTimeout(force);
      }
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
