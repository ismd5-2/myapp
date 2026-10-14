"use strict";
// Isolated core-artifact drill only; never deploys or connects to a production database.
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { fork, execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const hash = data => crypto.createHash("sha256").update(data).digest("hex");
const uri = process.env.MONGO_URI || "";
assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
const dbName = "app_ci_navigation_n8_rollback";
async function worker(root) {
  const mongoose = require("mongoose");
  await mongoose.connect(uri, { dbName });
  globalThis.configs = { setup_completed: true, analytics_enabled: false, single_login_session: false };
  const server = require(path.join(root, "app"))().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  process.send({ port: server.address().port });
  process.on("message", async value => {
    if (value !== "stop") return;
    await new Promise(resolve => server.close(resolve));
    require(path.join(root, "services/realtime")).close();
    await require(path.join(root, "services/cache")).stop();
    await require(path.join(root, "services/realtimeCluster")).stop();
    await mongoose.disconnect();
    process.exit(0);
  });
}
async function main() {
  const candidate = path.resolve(__dirname, "../.."),
    baseline = path.resolve(process.argv[2] || "");
  assert.notEqual(candidate, baseline);
  const mongoose = require("mongoose"),
    User = require(path.join(candidate, "models/User"));
  const auth = require(path.join(candidate, "services/auth"));
  const sha = root => execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const migrations = root =>
    fs
      .readdirSync(path.join(root, "migrations"))
      .filter(f => /\.js$/.test(f))
      .sort()
      .map(file => [file, hash(fs.readFileSync(path.join(root, "migrations", file)))]);
  assert.deepEqual(
    migrations(candidate),
    migrations(baseline),
    "This no-migration rollback drill requires identical migration artifacts"
  );
  await mongoose.connect(uri, { dbName });
  await mongoose.connection.dropDatabase();
  let child;
  const evidence = [];
  try {
    const owner = await User.create({
      name: "N8 retained owner",
      username: "n8_rollback",
      email: "rollback@example.invalid",
      passwordHash: "unused",
      role: "user",
      settings: { loginAlerts: false }
    });
    const session = await auth.createSession(owner, { get: () => "N8 rollback fixture", ip: "127.0.0.1" });
    await mongoose.connection.db.collection("n8_retained_marker").insertOne({ marker: "preserve-across-artifacts" });
    for (const root of [candidate, baseline, candidate]) {
      const releaseSha = sha(root);
      child = fork(__filename, [root], {
        env: { ...process.env, N8_ROLLBACK_CHILD: "1", RELEASE_SHA: releaseSha },
        stdio: ["ignore", "ignore", "pipe", "ipc"]
      });
      let stderr = "";
      child.stderr.on("data", value => {
        stderr = (stderr + value).slice(-1500);
      });
      const port = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Drill worker startup timeout")), 15000);
        child.once("message", value => {
          clearTimeout(timer);
          resolve(value.port);
        });
        child.once("exit", code => {
          clearTimeout(timer);
          reject(new Error("Drill worker exited " + code + ": " + stderr));
        });
      });
      const origin = "http://127.0.0.1:" + port;
      for (const endpoint of ["health", "ready"]) {
        const response = await fetch(origin + "/api/system/" + endpoint);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.release.releaseSha, releaseSha);
        if (endpoint === "ready") assert.equal(body.ready, true);
      }
      for (const route of ["/app", "/profile?tab=security", "/wallet"]) {
        const response = await fetch(origin + route, {
          redirect: "manual",
          headers: { Cookie: "auth_token=" + session.token }
        });
        assert.equal(response.status, 200, route + " must retain the same fixture session");
      }
      const script = await fetch(origin + "/js/scripts.js");
      assert.equal(
        hash(Buffer.from(await script.arrayBuffer())),
        hash(fs.readFileSync(path.join(root, "public/js/scripts.js")))
      );
      assert.equal(
        (await mongoose.connection.db.collection("n8_retained_marker").findOne({})).marker,
        "preserve-across-artifacts"
      );
      assert.equal((await User.findById(owner._id)).name, "N8 retained owner");
      evidence.push({
        releaseSha,
        health: 200,
        ready: true,
        authenticatedRoutes: 3,
        retainedData: true,
        scriptMatchesArtifact: true
      });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error("Drill worker shutdown timeout"));
        }, 10000);
        child.once("exit", code => {
          clearTimeout(timer);
          code === 0 ? resolve() : reject(new Error("Drill worker exit " + code));
        });
        child.send("stop");
      });
      child = null;
    }
    console.log(
      JSON.stringify(
        {
          database: dbName,
          migrationArtifactsIdentical: true,
          legs: evidence,
          limitation:
            "Core HTTP/session/data drill, not production deploy failure injection or installed-addon downgrade"
        },
        null,
        2
      )
    );
  } finally {
    child?.kill();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
(process.env.N8_ROLLBACK_CHILD ? worker(process.argv[2]) : main()).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
