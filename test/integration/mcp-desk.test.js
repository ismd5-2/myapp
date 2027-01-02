"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const uri = "mongodb://127.0.0.1:27017/app_ci";
test(
  "MCP Desk isolates workflows, sources and background work",
  {
    skip: process.env.MONGO_URI !== uri && "requires disposable app_ci MongoDB",
    timeout: 60000
  },
  async t => {
    const dbName = "app_ci_mcp_desk_" + randomBytes(8).toString("hex");
    await mongoose.connect(uri, { dbName });
    t.after(async () => {
      try {
        if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    });
    const { Record, Meter } = require("../../models/McpDesk");
    const { Agent } = require("../../models/Mcp");
    const team = require("../../services/mcp/desk/team");
    const access = require("../../services/mcp/policy");
    const agents = require("../../services/mcp/agents");
    const data = require("../../services/mcp/desk/sources");
    const catalog = require("../../services/mcp/catalog");
    const desk = require("../../services/mcp/desk/controller");
    const id = () => new mongoose.Types.ObjectId();
    const user = { role: "admin", _id: id() },
      device = id();
    const now = Date.now(),
      at = new Date(now - 1000),
      expiresAt = new Date(now + 3600000),
      sha = "c".repeat(40);
    const repository = { repositoryId: 88, sourceRevision: 1, installationId: 3 };
    const policy = { operations: true, operationsRevision: access.nonce(), emergencyEpoch: access.nonce() };
    const receipts = [];
    t.mock.method(require("../../services/githubRepository"), "current", async () => ({ ...repository }));
    t.mock.method(require("../../services/loginMethodsSettings"), "origin", () => "https://example.test");
    t.mock.method(require("../../services/releaseIdentity"), "current", () => ({ releaseSha: sha }));
    t.mock.method(access, "policy", async () => ({ ...policy }));
    t.mock.method(access, "adminActor", async req => req.user);
    t.mock.method(access, "backgroundActor", async (owner, trust) =>
      String(trust) === String(device) && String(owner) === String(user._id) ? user : null
    );
    t.mock.method(access, "receipt", async (_, action, client, decision, reason, extra) =>
      receipts.push({ action, decision, reason, extra })
    );
    const context = await data.project();
    const call = (operation, body = {}, owner = user) =>
      desk.handle({
        user: owner,
        params: { operation },
        adminActionContext: { device },
        body: operation === "view" ? {} : { context, ...body }
      });
    const read = tool => catalog.read(user, { tool, owner: user._id }, {}, () => now);
    const plan = { steps: [{ role: "packages", when: "always" }], budget: 1 };
    const denied = { statusCode: 403 },
      conflict = { statusCode: 409 };
    await Promise.all([Record.init(), Meter.init(), Agent.init()]);
    await t.test(
      "Encrypted memory is owner- and project-bound. Edits compare the revision even on expiry",
      async () => {
        const memo = { note: "<b>PRIVATE_NOTE</b>", plan, days: 7 };
        const save = revision => call("memory", { data: memo, revision });
        assert.equal(
          (await Promise.allSettled([save(null), save(null)])).filter(r => r.status === "fulfilled").length,
          1
        );
        assert(!JSON.stringify(await Record.collection.findOne({ slot: "memory" })).includes("PRIVATE_NOTE"));
        const { memory } = await call("view");
        assert.deepEqual(memory.data, memo);
        assert.equal((await call("view", {}, { ...user, _id: id() })).memory, null);
        await save(memory.revision);
        await assert.rejects(save(memory.revision), conflict);
        repository.sourceRevision++;
        assert.equal((await call("view")).memory, null);
        await assert.rejects(call("execute", { plan }), conflict);
        repository.sourceRevision--;
        const latest = await data.read(user._id, context, "memory");
        await Record.updateOne({ slot: "memory" }, { $set: { expiresAt: new Date(now - 20) } });
        assert.equal(await data.read(user._id, context, "memory"), null);
        await assert.rejects(save(latest.revision), conflict);
        await save(null);
        await call("memory", { data: null, revision: (await call("view")).memory.revision });
        assert.equal((await call("view")).memory, null);
        assert.doesNotMatch(JSON.stringify(receipts), /PRIVATE_NOTE|<b>/);
      }
    );
    await t.test("Daily reads are atomic across concurrent runs and roll over at midnight in Vietnam", async () => {
      const owner = id(),
        last = Date.parse("2026-01-02T16:59:59Z");
      await data.quota(owner, 95, last);
      const results = await Promise.allSettled([data.quota(owner, 1, last), data.quota(owner, 1, last)]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(results.find(r => r.status === "rejected").reason.statusCode, 429);
      assert.equal((await data.quota(owner, 0, last)).used, 96);
      assert.equal((await data.quota(owner, 0, last + 1000)).used, 0);
    });
    await t.test("Steps are sequential, skip unmet branches, deduplicate reads, and stop on revocation", async () => {
      const plan = {
        steps: [
          { role: "mobile", when: "always" },
          { role: "push", when: "issue" },
          { role: "orders", when: "clear" }
        ],
        budget: 5
      };
      const calls = [];
      const config = team.signed(plan, context, user);
      const guard = { signal: AbortSignal.timeout(4000), check: async () => {} };
      const observed = await team.execute(user, config, guard, async (_, c) => {
        calls.push(c.tool);
        throw Error("PRIVATE_ERROR");
      });
      assert.deepEqual(calls, ["mika_readiness", "notification_diagnostics", "notifyvn_health"]);
      assert.equal(observed.steps[2].skipped, true);
      assert.deepEqual(observed.metrics, { checks: 3, reviewCount: 1 });
      assert.doesNotMatch(JSON.stringify(observed), /PRIVATE_ERROR/);
      let checks = 0;
      await assert.rejects(
        team.execute(
          user,
          config,
          {
            ...guard,
            check: async () => {
              if (++checks > 2) throw Error("revoked");
            }
          },
          async () => null
        ),
        /revoked/
      );
      policy.halted = true;
      await assert.rejects(call("execute", { plan }), denied);
      policy.halted = false;
      await assert.rejects(call("execute", { plan }, { ...user, role: "user" }), denied);
      await assert.rejects(
        call("import", { slot: "sentry", data: { at: at.toISOString(), token: "PRIVATE" }, revision: null }),
        { statusCode: 400 }
      );
      assert.equal((await call("preview", { plan })).units, 5);
    });
    await t.test(
      "Ad hoc and scheduled execution share evidence. One claim, no retained artifacts and no replay after pause",
      async () => {
        const report = {
          at: at.toISOString(),
          builds: [
            {
              product: "native",
              code: 42,
              version: "1.0.0",
              bytes: 500,
              digest: "d".repeat(64),
              expected: "e".repeat(64),
              builtAt: at.toISOString()
            }
          ]
        };
        await call("import", { slot: "packages", data: report, revision: null });
        const result = await call("execute", { plan });
        assert.equal(result.focus, "artifact");
        assert.equal(result.steps[0].cards[0].manual, true);
        const schedule = { plan, revision: null, notify: false, hour: 0, background: true };
        await call("schedule", schedule);
        await assert.rejects(call("schedule", schedule), conflict);
        const key = { kind: "team", owner: user._id };
        const due = () => Agent.updateOne(key, { $set: { nextAt: new Date(Date.now() - 5000) } });
        await due();
        await Promise.all([agents.tick(), agents.tick()]);
        const state = await call("view");
        assert.equal(state.schedule.state, "done");
        assert.equal(state.schedule.history.length, 1);
        assert.equal(state.schedule.history[0].focus, "artifact");
        assert.doesNotMatch(JSON.stringify(state.schedule.history), /dddddddd|digest|builds/);
        await agents.disable({ user, params: { kind: "team", revision: state.schedule.revision } });
        assert.equal((await call("view")).schedule.enabled, false);
        await call("schedule", { ...schedule, revision: (await call("view")).schedule.revision });
        await due();
        repository.sourceRevision++;
        await agents.tick();
        assert.equal((await Agent.findOne(key)).state, "revoked");
        repository.sourceRevision--;
        await call("import", { slot: "packages", data: null, revision: state.inputs[0].revision });
        assert.equal((await call("execute", { plan })).focus, "coverage");
      }
    );
    await t.test("CI, incident, SEO and analytics data remain scoped, aggregated and time-bounded", async () => {
      await require("../../models/CiRunMetric").collection.insertMany(
        [88, 89].map(repositoryId => ({
          repositoryId,
          runId: 1,
          attempt: 2,
          hostedSeconds: 60,
          unknownSeconds: 2,
          completedAt: at,
          expiresAt,
          conclusion: "failure"
        }))
      );
      const ci = await read("ci_efficiency");
      assert.equal(ci.sample, 1);
      assert.equal(ci.scenarioSeconds, 15);
      await require("../../models/Incident").collection.insertMany(
        [sha, "e".repeat(40), ""].map((releaseSha, i) => ({
          releaseSha,
          firstSeenAt: at,
          lastSeenAt: at,
          count: i + 1,
          status: "open",
          severity: "critical",
          fingerprint: String(i)
        }))
      );
      const incidents = await read("release_incidents");
      assert.deepEqual(
        [incidents.sameRelease, incidents.otherRelease, incidents.unknown, incidents.repeated],
        [1, 1, 1, 2]
      );
      const seo = require("../../models/SeoReleaseCheck");
      t.mock.method(require("../../services/seoRendering"), "origin", () => "https://example.test");
      const channel = require("../../services/seoReleaseCheck").channelFor("https://example.test", undefined);
      await seo.collection.insertOne({
        _id: "different",
        sha,
        channel: "other",
        checkedAt: new Date(now),
        expiresAt,
        report: { rows: [{ issues: [] }] }
      });
      assert.equal((await read("seo_snapshot")).pages, null);
      await seo.collection.insertOne({
        channel,
        _id: "a",
        sha,
        checkedAt: at,
        expiresAt,
        report: { rows: [{ issues: ["canonical"] }, { issues: [] }], regressions: [] }
      });
      assert.equal((await read("seo_snapshot")).canonical, 1);
      await require("../../models/Session").collection.insertMany(
        [1, 2, 10].map((d, i) => ({
          visitorId: "PRIVATE",
          sessionId: String(i),
          startedAt: new Date(now - d * data.day),
          registeredAt: i === 1 ? at : null
        }))
      );
      const traffic = await read("visitor_trends");
      assert.deepEqual([traffic.sessions, traffic.registrations, traffic.previous, traffic.visitors], [2, 1, 1, 1]);
      assert.doesNotMatch(JSON.stringify(traffic), /PRIVATE/);
    });
    await t.test("Only owned non-revoked Android devices contribute notification timing", async () => {
      const list = [{ createdBy: user._id }, { createdBy: id() }, { createdBy: user._id, revokedAt: at }].map(
        (d, i) => ({ ...d, _id: id(), lastSeen: at, tokenHash: String(i) })
      );
      await require("../../models/AndroidDevice").collection.insertMany(list);
      await require("../../models/AndroidNotification").collection.insertMany(
        [...list, list[0]].map((d, i) => ({
          device: d._id,
          eventId: "id" + i,
          receivedAt: at,
          postedAt: i === 3 ? now : now - 65000,
          expiresAt,
          ciphertext: "PRIVATE"
        }))
      );
      const n = await read("notification_diagnostics");
      assert.deepEqual([n.devices, n.events, n.delayed, n.clockUnknown, n.p95Ms], [1, 2, 1, 1, 64000]);
      assert.doesNotMatch(JSON.stringify(n), /PRIVATE/);
    });
    await t.test("Wallet credit linkage by deposit and trusted food orders use opaque references", async t => {
      const transaction = id(),
        deposit = id(),
        buyer = id();
      await require("../../models/WalletDeposit").collection.insertOne({
        _id: deposit,
        status: "approved",
        user: buyer,
        transaction,
        amount: 90
      });
      await require("../../models/WalletTransaction").collection.insertOne({
        _id: transaction,
        user: buyer,
        amount: 90,
        balanceBefore: 1,
        balanceAfter: 91,
        type: "credit",
        source: "deposit",
        sourceId: deposit,
        currency: "VND"
      });
      const stats = await read("deposit_reconciliation");
      assert.equal(stats.matched, 1);
      assert.equal(stats.bankVerified, false);
      const Addon = require("../../models/Addon");
      const addon = await Addon.create({
        _id: "food-order",
        enabled: true,
        manifest: { id: "food-order", native: { entry: "host.js" }, version: "1.13.0" },
        digest: "a".repeat(64),
        trust: { contentDigest: "b".repeat(64) }
      });
      t.mock.method(require("../../services/addons/governance"), "trustStatus", async () => ({
        trusted: true,
        allowNative: true
      }));
      const start = require("../../services/mcp/deviceOrders").windowStart(7, now);
      await mongoose.connection.collection("addon_food-order_order").insertMany([
        {
          createdAt: new Date(start),
          status: "completed",
          fulfilledAt: at,
          total: 85,
          items: [{ productId: "PRIVATE", quantity: 3 }]
        },
        { createdAt: at, status: "cancelled", total: 100 },
        { createdAt: new Date(start - 1), fulfilledAt: new Date(start - 1), status: "delivered", total: 15 }
      ]);
      const menu = await read("menu_trends");
      assert.deepEqual(
        [menu.placed, menu.cancelled, menu.revenueVnd, menu.previousVnd, menu.peakHour, menu.top[0].quantity],
        [2, 1, 85, 15, 0, 3]
      );
      assert.doesNotMatch(JSON.stringify(menu), /PRIVATE/);
      await addon.updateOne({ $set: { "health.quarantinedAt": at } });
      assert.equal((await read("menu_trends")).available, false);
    });
  }
);
