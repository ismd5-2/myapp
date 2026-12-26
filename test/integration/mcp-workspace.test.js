"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { randomBytes } = require("node:crypto");
const uri = "mongodb://127.0.0.1:27017/app_ci";
test(
  "MCP workspace reads isolated aggregates, binds decisions and rechecks provider generations",
  {
    skip: process.env.MONGO_URI !== uri && "requires disposable app_ci MongoDB",
    timeout: 60000
  },
  async t => {
    const dbName = "app_ci_mcp_workspace_" + randomBytes(8).toString("hex");
    await mongoose.connect(uri, { dbName });
    try {
      const catalog = require("../../services/mcp/catalog");
      const registry = require("../../services/mcp/requests");
      const user = { role: "admin", _id: new mongoose.Types.ObjectId() };
      const now = Date.parse("2026-12-26T08:00:00.000Z");
      const read = (tool, args = {}) => catalog.read(user, { tool, owner: user._id }, args, () => now);
      await t.test(
        "Order reporting requires a healthy trusted installation and excludes customer identity",
        async t => {
          const table = mongoose.connection.collection("addon_food-order_order");
          const Addon = require("../../models/Addon");
          const at = new Date(now - 5000),
            previous = new Date("2026-12-25T16:59:59.999Z");
          const rows = [
            { status: "completed", total: 25000, createdAt: previous, fulfilledAt: at },
            { status: "delivered", total: 30000, createdAt: at, history: [{ status: "delivered", at }], updatedAt: at },
            { status: "completed", total: 30000, createdAt: previous, fulfilledAt: previous },
            { status: "cancelled", total: 123, createdAt: at },
            { status: "preparing", total: 4000, createdAt: at },
            { status: "new", createdAt: previous },
            { status: "new", createdAt: at, _trash: { at } }
          ];
          await table.insertMany(rows.map(r => ({ ...r, customer: { name: "PRIVATE_", phone: "PRIVATE_" } })));
          assert.equal((await read("food_order_summary")).state, "unavailable");
          const addon = await Addon.create({
            _id: "food-order",
            enabled: true,
            manifest: { id: "food-order", native: { entry: "host.js" }, version: "1.13.0" },
            digest: "a".repeat(64),
            trust: { contentDigest: "b".repeat(64) }
          });
          const trust = t.mock.method(require("../../services/addons/governance"), "trustStatus", async () => ({
            trusted: true,
            allowNative: true
          }));
          const data = await read("food_order_summary", { days: 1 });
          assert.equal(data.revenueVnd, 55000);
          assert.equal(data.pending, 1);
          assert.equal(data.cancelled, 1);
          assert.equal(data.created, 3);
          assert.equal(data.fulfilled, 2);
          assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|phone|name/);
          await table.insertOne({ createdAt: at, fulfilledAt: at, status: "completed" });
          assert.equal((await read("food_order_summary")).revenueVnd, null);
          const report = await require("../../services/mcp/report").observe({ kind: "restaurant" }, user);
          assert(!JSON.stringify(report).includes("revenue"));
          trust.mock.mockImplementation(async () => ({ trusted: false, allowNative: true }));
          assert.equal((await read("food_order_summary")).state, "unavailable");
          await addon.updateOne({ $set: { "health.quarantinedAt": at } });
          assert.equal((await read("food_order_summary")).state, "unavailable");
        }
      );
      await t.test(
        "Support review is read only, excludes merged tickets and expires when the ticket changes",
        async () => {
          const Ticket = require("../../models/SupportTicket");
          const item = await Ticket.create({
            subject: "PRIVATE_",
            category: "access",
            priority: "urgent",
            replyDueAt: new Date(now - 1)
          });
          await Ticket.create({ subject: "PRIVATE_", category: "access", mergedInto: item._id });
          const data = await read("support_queue");
          assert.deepEqual(data, { total: 1, urgent: 1, overdue: 1, unassigned: 1, waiting: 0, next: "urgent" });
          const request = { tool: "support_triage_request", parameters: { ticketId: String(item._id) } };
          const before = await registry.resolve(user, request);
          assert.doesNotMatch(JSON.stringify(before), /PRIVATE_|access|subject/);
          await Ticket.updateOne({ _id: item._id }, { $set: { priority: "normal" } });
          assert.notEqual((await registry.resolve(user, request)).binding, before.binding);
          await Ticket.updateOne({ _id: item._id }, { $set: { status: "closed" } });
          assert.equal(await registry.resolve(user, request), null);
          assert.equal((await read("support_queue")).total, 0);
        }
      );
      await t.test("Mika readiness enforces both flags, the current owner and device revocation", async t => {
        const flags = t.mock.method(require("../../services/mika/policy"), "flags", () => ({
          enabled: false,
          mcpInbound: true
        }));
        const Device = require("../../models/AndroidDevice");
        const { Connection, Proposal } = require("../../models/Mika");
        const device = new mongoose.Types.ObjectId(),
          other = new mongoose.Types.ObjectId();
        await Device.collection.insertMany([
          { _id: device, createdBy: user._id, lastSeen: new Date(now) },
          { _id: other, createdBy: new mongoose.Types.ObjectId() }
        ]);
        const base = { owner: user._id, device, revision: "one", verifiedAt: new Date(now - 1), confirmed: true };
        await Connection.collection.insertMany([
          { ...base, pin: "a" },
          { ...base, device: other, pin: "b" }
        ]);
        await Proposal.collection.insertOne({ ...base, receipt: "1", until: new Date(now + 9000), state: "pending" });
        assert.equal((await read("mika_readiness")).state, "disabled");
        flags.mock.mockImplementation(() => ({ enabled: true, mcpInbound: true }));
        const data = await read("mika_readiness");
        assert.equal(data.verified, 1);
        assert.equal(data.waiting, 1);
        assert.equal(data.stale, 0);
        assert(!JSON.stringify(data).includes(String(device)));
        await Device.collection.updateOne({ _id: device }, { $set: { revokedAt: new Date() } });
        assert.equal((await read("mika_readiness")).verified, 0);
      });
      await t.test(
        "Advanced GitHub registration rejects a source change and revocation before releasing evidence",
        async t => {
          const { Policy } = require("../../models/Mcp");
          const remote = require("../../services/mcp/remotes");
          const policy = require("../../services/mcp/policy");
          const transport = require("../../services/mcp/remoteTransport");
          t.mock.method(policy, "adminActor", async () => user);
          t.mock.method(policy, "receipt", async () => {});
          t.mock.method(policy, "changed", () => {});
          let repo = { repository: "demo/current", repositoryId: 32, owner: "demo", name: "current" };
          t.mock.method(require("../../services/githubRepository"), "current", async () => repo);
          t.mock.method(require("../../services/mcp/report"), "available", async () => []);
          const req = {
            user,
            params: { provider: "github_review" },
            body: { token: "github_pat_" + randomBytes(32).toString("hex") }
          };
          await assert.rejects(remote.add(req));
          await Policy.create({ _id: "mcp", revision: "one", operations: true, operationsRevision: "enabled" });
          await remote.add(req);
          const list = await remote.list(req);
          assert(!JSON.stringify(list).includes("github_pat_"));
          const row = list.items.find(x => x.provider === "github_review");
          const body = { revision: row.revision, topic: "review", number: 1 };
          const call = () => remote.run({ ...req, body });
          const sdk = t.mock.method(transport, "run", async () => ({
            analysis: { metrics: { files: 2 }, issues: ["markup"] }
          }));
          assert.equal((await call()).analysis.focus, "markup");
          repo = { ...repo, repositoryId: 33 };
          await assert.rejects(call());
          assert.equal(sdk.mock.callCount(), 1);
          repo = { ...repo, repositoryId: 32 };
          sdk.mock.mockImplementation(async () => {
            await Policy.updateOne({ _id: "mcp" }, { $set: { operationsRevision: "new" } });
            return { analysis: { metrics: { files: 2 }, issues: [] } };
          });
          await assert.rejects(call());
          assert.equal((await remote.list(req)).items.find(r => r.provider === "github_review").canUse, false);
          await assert.rejects(call());
        }
      );
    } finally {
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
