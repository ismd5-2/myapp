const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const services = require("../../services");
const center = require("../../services/incidentCenter");
const Incident = require("../../models/Incident");
const Attempt = require("../../models/IncidentAttempt");
const Event = require("../../models/IncidentEvent");
const Policy = require("../../models/IncidentPolicy");
const User = require("../../models/User");
const createApp = require("../../app");
const { httpClient, until } = require("../helpers/core-client");
const uri = process.env.QUANGIT_MANAGEMENT_MONGO_URI || process.env.MONGO_URI || "";
test(
  "incident episodes, permission gates, one-shot repair, recurrence and interrupted outcomes use actual HTTP and MongoDB",
  {
    timeout: 210000,
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:(27017\/app_ci|27177\/app_ci_qmanagement|37311\/app_ci_incident_fixture)$/.test(
        uri
      ) && "requires disposable app_ci"
  },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_incident_center" });
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    await Promise.all([Incident.init(), Event.init(), Attempt.init(), Policy.init()]);
    const originalCheck = services.moduleRegistry.check,
      originalRun = services.repairTools.run;
    const server = createApp().listen(0, "127.0.0.1");
    let count = 0,
      state = "degraded";
    services.moduleRegistry.check = async id =>
      id === "config" ? { status: state, reason: state === "healthy" ? "" : "config_not_loaded" } : originalCheck(id);
    services.repairTools.run = async id => {
      assert.equal(id, "cache_rebuild");
      count++;
      state = "healthy";
      return { repaired: true };
    };
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const admin = await User.create({
        name: "Incident Admin",
        email: "incident-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false },
        emailVerification: { verified: true }
      });
      const session = await services.auth.createSession(admin, { ip: "127.0.0.1", get: () => "incident fixture" });
      const client = await httpClient(base, session.token),
        guest = await httpClient(base);
      assert.equal((await guest.request("/api/admin/core/incidents")).status, 401);
      const payload = {
        level: "error",
        message: "config runtime unavailable",
        module: "config",
        error: { code: "config_not_loaded", message: "test" },
        token: "do-not-expose"
      };
      const captured = await Promise.all(Array.from({ length: 5 }, () => services.incidents.capture(payload)));
      const first = captured[0];
      const id = String(first._id);
      assert.equal(new Set(captured.map(x => String(x._id))).size, 1);
      assert.equal((await Incident.findById(id)).count, 5);
      assert.equal(
        await Event.countDocuments({ incident: id, type: "occurrence" }),
        1,
        "sample volume is bounded per minute"
      );
      const detail = (await client.request("/api/admin/core/incidents/" + id)).payload.data;
      assert.doesNotMatch(JSON.stringify(detail), /do-not-expose/);
      assert.equal(detail.confirmed, false);
      await services.incidents.setStatus(id, "resolved", admin._id);
      await services.incidents.capture(payload);
      assert.equal((await Incident.findById(id)).episode, 2);
      assert.equal((await client.request("/api/admin/core/incidents?q=%28a%2B%29%2B%24")).status, 200);
      const now = new Date();
      await Event.insertMany(
        Array.from({ length: 65 }, (_, i) => ({
          _id: id + ":fixture:" + String(i).padStart(3, "0"),
          incident: id,
          type: "diagnosis",
          createdAt: now,
          expiresAt: new Date(Date.now() + 86400000)
        }))
      );
      const page = (await client.request("/api/admin/core/incidents/" + id)).payload.data;
      const next = (
        await client.request("/api/admin/core/incidents/" + id + "?before=" + encodeURIComponent(page.nextBefore))
      ).payload.data;
      assert.equal(
        new Set([...page.events, ...next.events].map(x => x._id)).size,
        page.events.length + next.events.length,
        "same-timestamp cursor has no duplicates or skipped boundary records"
      );
      assert.ok([...page.events, ...next.events].filter(x => x._id.includes(":fixture:")).length === 65);
      let preview = (
        await client.request("/api/admin/core/incidents/" + id + "/preview", "POST", { runbook: "config_rebuild" })
      ).payload.data;
      const other = { user: { _id: new mongoose.Types.ObjectId(), role: "admin" } };
      await assert.rejects(center.execute(other, id, preview.id), e => e.statusCode === 404);
      const calls = await Promise.all([
        client.request("/api/admin/core/incidents/" + id + "/execute", "POST", { attempt: preview.id }),
        client.request("/api/admin/core/incidents/" + id + "/execute", "POST", { attempt: preview.id })
      ]);
      assert.ok(calls.some(x => x.status === 202));
      await until(async () => ["succeeded", "failed"].includes((await Attempt.findById(preview.id)).status), 45000);
      assert.equal((await Attempt.findById(preview.id)).status, "succeeded");
      assert.equal(count, 1);
      assert.equal((await Incident.findById(id)).status, "resolved");
      await Attempt.updateMany(
        { runbook: "config_rebuild" },
        { $set: { startedAt: new Date(Date.now() - 6 * 60000) } }
      );
      state = "degraded";
      const second = await services.incidents.capture({ ...payload, message: "config recurrence fixture" });
      const id2 = String(second._id);
      preview = (
        await client.request("/api/admin/core/incidents/" + id2 + "/preview", "POST", { runbook: "config_rebuild" })
      ).payload.data;
      await client.request("/api/admin/core/incidents/" + id2 + "/execute", "POST", { attempt: preview.id });
      await until(async () => (await Attempt.findById(preview.id)).status === "observing", 5000);
      await services.incidents.capture({ ...payload, message: "config recurrence fixture" });
      await until(async () => (await Attempt.findById(preview.id)).status === "failed", 45000);
      await until(async () => (await Incident.findById(id2)).status === "open", 5000);
      assert.equal(
        (await Incident.findById(id2)).status,
        "open",
        "fresh occurrence prevents closure despite healthy health probes"
      );
      // A final failed sample must retain the incident and its evidence.
      await Attempt.updateMany(
        { runbook: "config_rebuild" },
        { $set: { startedAt: new Date(Date.now() - 6 * 60000) } }
      );
      state = "degraded";
      const finalIncident = await services.incidents.capture({ ...payload, message: "final health sample fixture" });
      const finalId = String(finalIncident._id);
      const finalPreview = await center.preview({ user: admin }, finalId, "config_rebuild");
      await center.execute({ user: admin }, finalId, finalPreview.id);
      await until(async () => (await Attempt.findById(finalPreview.id)).status === "observing", 5000);
      let samples = 0;
      services.moduleRegistry.check = async id =>
        id === "config"
          ? { status: ++samples <= 3 ? "healthy" : "degraded", reason: "final_sample" }
          : originalCheck(id);
      await until(async () => (await Attempt.findById(finalPreview.id)).status === "failed", 45000);
      await until(async () => (await Incident.findById(finalId)).status === "open", 5000);
      assert.equal((await Incident.findById(finalId)).status, "open");
      assert.equal((await Attempt.findById(finalPreview.id)).after.status, "degraded");
      services.moduleRegistry.check = async id =>
        id === "config" ? { status: state, reason: "config_not_loaded" } : originalCheck(id);
      const interrupted = await Attempt.create({
        incident: id2,
        runbook: "nginx_temp",
        status: "running",
        lastHeartbeatAt: new Date(Date.now() - 4 * 60000),
        expiresAt: new Date(Date.now() + 60000)
      });
      const auto = await center.autoStarted(finalIncident, { moduleId: "config" });
      assert.equal(auto.lastHeartbeatAt.getTime(), auto.startedAt.getTime());
      await Attempt.updateOne(
        { _id: auto._id },
        { $unset: { lastHeartbeatAt: "" }, $set: { startedAt: new Date(Date.now() - 4 * 60000) } }
      );
      await center.recoverInterrupted();
      assert.equal((await Attempt.findById(interrupted._id)).status, "unknown");
      assert.equal((await Attempt.findById(auto._id)).status, "unknown");
      await center.autoFinished(finalIncident, auto, true, { status: "healthy" });
      assert.equal(
        (await Attempt.findById(auto._id)).status,
        "unknown",
        "late completion cannot overwrite an unknown result"
      );
      const mail = require("../../services/email"),
        originalSmtp = mail.smtpSettings,
        originalVerify = mail.verify;
      try {
        mail.smtpSettings = () => ({ host: "fixture.invalid", fromEmail: "fixture@example.invalid" });
        mail.verify = async () => true;
        const emailIncident = await services.incidents.capture({ message: "email.outbox_failed", module: "email" });
        await require("../../models/EmailOutbox").create([
          {
            to: "a@example.invalid",
            payload: "fixture",
            status: "pending",
            nextAttemptAt: new Date(Date.now() + 60000),
            expiresAt: new Date(Date.now() + 86400000),
            purgeAt: new Date(Date.now() + 86400000)
          },
          {
            to: "b@example.invalid",
            payload: "fixture",
            status: "failed",
            expiresAt: new Date(Date.now() + 86400000),
            purgeAt: new Date(Date.now() + 86400000)
          }
        ]);
        const evidence = (await center.diagnose({ user: admin }, String(emailIncident._id))).evidence;
        assert.equal(evidence.due, 0);
        assert.equal(evidence.outstanding, 1);
        assert.equal(evidence.failed, 1);
        assert.equal(
          center.healthy({ id: "email_drain" }, evidence),
          false,
          "backoff and failed mail never count as recovered"
        );
      } finally {
        mail.smtpSettings = originalSmtp;
        mail.verify = originalVerify;
      }
      const beforePolicy = await center.policies();
      await center.updatePolicies(
        { user: admin },
        { paused: true, revision: beforePolicy.revision, rules: { config_rebuild: true } }
      );
      assert.equal(await center.automaticAllowed("config"), false);
      await assert.rejects(
        center.updatePolicies({ user: admin }, { paused: false, revision: beforePolicy.revision, rules: {} }),
        e => e.statusCode === 409
      );
      await assert.rejects(
        center.updatePolicies({ user: { role: "user" } }, { paused: false, revision: 0, rules: {} }),
        e => e.statusCode === 403
      );
      const stats = await center.stats({ user: admin });
      assert.ok(stats.outcomes.some(x => x._id.status === "succeeded"));
      assert.ok(stats.outcomes.some(x => x._id.status === "failed"));
    } finally {
      services.moduleRegistry.check = originalCheck;
      services.repairTools.run = originalRun;
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
    }
  }
);
