const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const Incident = require("../../models/Incident");
const CoreEvent = require("../../models/CoreEvent");
const auth = require("../../services/auth");
const { httpClient, until } = require("../helpers/core-client");

const uri = process.env.MONGO_URI || "";

test(
  "event timeline correlates HTTP actor, resource and audit records",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_event_timeline"));
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      retention_coreEvents_days: 30
    });

    const password = "event-timeline-password";
    const admin = await User.create({
      name: "Timeline Admin",
      username: "timeline_admin",
      email: "timeline@example.invalid",
      passwordHash: await bcrypt.hash(password, 8),
      role: "admin",
      settings: { loginAlerts: false }
    });
    const incident = await Incident.create({
      fingerprint: "a".repeat(64),
      title: "Timeline fixture",
      status: "open",
      severity: "error",
      count: 1
    });

    const server = createApp().listen(0, "127.0.0.1");
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const session = await auth.createSession(admin, { ip: "127.0.0.1", get: () => "Timeline test" });
      const client = await httpClient(base, session.token);

      const changed = await client.request("/api/admin/core/incidents/" + incident._id, "PATCH", {
        status: "resolved"
      });
      assert.equal(changed.status, 200);

      await until(() => CoreEvent.countDocuments({ name: "incident.status.updated" }).then(count => count === 1));
      const events = await client.request(
        "/api/admin/core/events?resourceType=incident&resourceId=" + incident._id + "&q=incident"
      );
      assert.equal(events.status, 200);
      assert.equal(events.payload.data.total, 1);
      assert.equal(events.payload.data.retention.days, 30);
      const event = events.payload.data.items[0];
      assert.equal(event.name, "incident.status.updated");
      assert.equal(event.resource.type, "incident");
      assert.equal(event.resource.id, String(incident._id));
      assert.equal(String(event.actor._id), String(admin._id));
      assert.match(event.requestId, /^[A-Za-z0-9._:-]+$/);
      assert.equal(event.correlationId, event.requestId);

      const audit = await client.request("/api/admin/audit?requestId=" + encodeURIComponent(event.requestId));
      assert.equal(audit.status, 200);
      assert.ok(audit.payload.data.items.some(item => item.action === "incident.status"));

      const invalidActor = await client.request("/api/admin/core/events?actor=not-an-object-id");
      assert.equal(invalidActor.status, 400);
    } finally {
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
