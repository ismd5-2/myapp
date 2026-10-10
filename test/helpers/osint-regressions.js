/** Run only against a disposable OSINT Mongo database; never production. */
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const express = require("express");
const factory = require("../../examples/addons/osint/host");
const queue = require("../../services/jobQueue");
const createJobs = require("../../services/addons/jobs");
const secrets = require("../../services/secretCrypto");
const CoreJob = require("../../models/CoreJob");

async function main() {
  const uri = process.env.OSINT_TEST_MONGO_URI || "";
  if (!uri.endsWith("/osint_test")) throw new Error("Requires disposable /osint_test database");
  await mongoose.connect(uri);
  const originalFetch = global.fetch;
  let mode = "success";
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/health"))
      return new Response(
        JSON.stringify({ ready: true, tool: new URL(url).hostname.replace("osint-", ""), version: "test" })
      );
    if (String(url).endsWith("/cancel")) return new Response('{"cancelled":true}');
    if (mode === "hang")
      return new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
        if (options.signal.aborted) reject(options.signal.reason);
      });
    if (mode === "fail") return new Response("do-not-leak-provider-key", { status: 500 });
    return new Response(
      JSON.stringify({ tool: "sherlock", entries: [{ site: "test", url: "https://example.com/quang" }] })
    );
  };
  const changes = [];
  const jobs = createJobs("osint", { jobsPerMinute: 100 });
  const timers = new Map();
  const host = {
    id: "osint",
    mongoose,
    express,
    model: (name, schema) => mongoose.model("OsintTest" + name, schema),
    services: {
      AppError: require("../../services/appError"),
      jobs,
      secrets,
      realtime: { emitLocalUser: (owner, event, data) => changes.push({ owner, event, data }) },
      audit: { record: async () => {} },
      cron: {
        every: (_, callback) => {
          const id = timers.size + 1;
          timers.set(id, callback);
          return id;
        },
        clear: id => timers.delete(id)
      }
    }
  };
  const addon = factory(host);
  const app = express();
  app.use(express.json());
  const userA = new mongoose.Types.ObjectId(),
    userB = new mongoose.Types.ObjectId();
  app.use((req, res, next) => {
    req.user = { _id: req.headers["x-owner"] === "b" ? userB : userA, role: req.headers["x-role"] || "admin" };
    res.apiSuccess = data => res.json({ status: true, data });
    next();
  });
  app.use(addon.api);
  app.use((error, req, res, next) =>
    res.status(error.statusCode || 500).json({ error: error.i18nKey || error.message })
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const sherlock = "/tools/sherlock";
  const request = async (path, method = "GET", body, headers = {}) => {
    const response = await originalFetch(base + sherlock + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { httpStatus: response.status, ...(await response.json()) };
  };
  const waitStatus = async (id, status) => {
    for (let i = 0; i < 100; i++) {
      const response = await request("/scans/" + id);
      if (response.data.status === status) return response.data;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error("Timed out waiting for " + status);
  };
  try {
    await addon.init();
    const migrated = new mongoose.Types.ObjectId();
    await mongoose.models.OsintTestsherlock_Scan.create({
      _id: migrated,
      owner: String(userA),
      target: "legacy",
      kind: "username",
      status: "completed",
      result: { entries: [] }
    });
    assert.equal((await request("/scans/" + migrated)).data.target, "legacy");
    await queue.init();
    assert.equal((await request("/scans", "POST", { kind: "username", target: "quang" })).httpStatus, 503);
    assert.equal(
      (
        await request(
          "/settings",
          "PUT",
          { endpoint: "http://osint-sherlock:8765/", token: "test-key", bearer: true },
          { "x-role": "user" }
        )
      ).httpStatus,
      403
    );
    assert.equal(
      (await request("/settings", "PUT", { endpoint: "http://osint-sherlock:8765/", token: "test-key", bearer: true }))
        .httpStatus,
      200
    );
    const settings = (await request("/settings")).data;
    assert(settings.hasToken && !Object.hasOwn(settings, "token"));
    const stored = await mongoose.models.OsintTestsherlock_Settings.findById("worker").select("+token").lean();
    assert.notEqual(stored.token, "test-key");
    assert.equal((await request("/scans", "POST", { kind: "username", target: "x;id" })).httpStatus, 400);
    const submitted = await request("/scans", "POST", { kind: "username", target: "quang" });
    assert.equal(submitted.httpStatus, 200);
    const id = submitted.data.id;
    const completed = await waitStatus(id, "completed");
    assert.equal((await originalFetch(base + "/tools/amass/scans/" + id)).status, 404);
    assert.equal((await originalFetch(base + "/tools/invalid/")).status, 404);
    assert.equal(queue.registered().filter(name => name.startsWith("addon.osint.")).length, 5);
    assert.equal(completed.result.entries.length, 1);
    assert.equal((await request("/scans/" + id, "GET", null, { "x-owner": "b" })).httpStatus, 404);
    assert.equal((await request("/scans/" + id + "/download", "GET", null, { "x-owner": "b" })).httpStatus, 404);
    assert.equal((await request("/scans/" + id + "/cancel", "POST", {}, { "x-owner": "b" })).httpStatus, 404);
    assert.equal((await request("/scans/" + id, "DELETE", null, { "x-owner": "b" })).httpStatus, 404);
    const download = await originalFetch(base + sherlock + "/scans/" + id + "/download");
    assert.match(download.headers.get("content-disposition"), /attachment/);
    assert.equal((await download.json()).result.entries.length, 1);
    mode = "hang";
    const second = (await request("/scans", "POST", { kind: "username", target: "cancel_me" })).data.id;
    await waitStatus(second, "running");
    assert.equal((await request("/scans", "POST", { kind: "username", target: "duplicate" })).httpStatus, 409);
    assert.equal((await request("/scans/" + second + "/cancel", "POST", {})).httpStatus, 200);
    await waitStatus(second, "cancelled");
    assert.equal((await request("/scans/" + second + "/download")).httpStatus, 409);
    mode = "fail";
    const third = (await request("/scans", "POST", { kind: "username", target: "fail_me" })).data.id;
    const failed = await waitStatus(third, "failed");
    assert.equal(failed.error, "osint.workerFailed");
    assert(!JSON.stringify(failed).includes("do-not-leak"));
    mode = "hang";
    const fourth = (await request("/scans", "POST", { kind: "username", target: "stop_me" })).data.id;
    await waitStatus(fourth, "running");
    await addon.stop();
    await waitStatus(fourth, "failed");
    assert(!queue.registered().includes("addon.osint.scan_sherlock"));
    assert.equal(timers.size, 0);
    assert(changes.every(change => change.owner === String(userA)));
    await addon.removeData();
    assert.equal(await mongoose.models.OsintTestsherlock_Scan.countDocuments(), 0);
    console.log(
      "OSINT isolated Mongo: encrypted settings, roles, ownership, queue, cancellation, failures, download and disable PASS"
    );
  } finally {
    await addon.stop().catch(() => {});
    await queue.drain({ timeoutMs: 3000 });
    global.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
