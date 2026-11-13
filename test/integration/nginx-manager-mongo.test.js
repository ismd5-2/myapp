const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const services = require("../../services");
const manager = require("../../services/nginxManager");
const bridge = require("../../services/adminHostBridge");
const Run = require("../../models/NginxOperation");
const Draft = require("../../models/NginxDraft");
const Lock = require("../../models/OperationLock");
const User = require("../../models/User");
const Config = require("../../models/Config");
const createApp = require("../../app");
const { httpClient, until } = require("../helpers/core-client");
test(
  "Nginx HTTP/Mongo approvals, private drafts, task receipts and failure admission",
  {
    skip: !process.env.NGINX_MONGO_URI,
    timeout: 180000
  },
  async t => {
    assert.match(process.env.NGINX_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37111\/app_ci$/);
    const previousSha = process.env.RELEASE_SHA;
    process.env.RELEASE_SHA = "a".repeat(40);
    await mongoose.connect(process.env.NGINX_MONGO_URI, { dbName: "app_ci_nginx_manager", autoIndex: false });
    await mongoose.connection.dropDatabase();
    const original = { list: bridge.list, run: bridge.run, audit: services.audit.record };
    const receipts = new Map();
    let calls = 0,
      loseResponse = false,
      server;
    bridge.list = async () => [{ id: "primary", source: "updater", configured: true, enabled: true, label: "Fixture" }];
    bridge.run = async (host, action, input) => {
      assert.equal(host, "primary");
      if (action === "capacity-reserve" || action === "capacity-release") return {};
      if (action === "nginx-snapshot")
        return {
          version: 1,
          identity: "b".repeat(64),
          instances: [{ id: "system", kind: "system", capabilities: {} }]
        };
      if (action === "nginx-config" && input.validate) {
        assert.match(input.release, /^[a-f0-9]{40}$/);
        return {
          validationVersion: 1,
          valid: !input.params.content.includes("invalid_directive"),
          output: "checked fixture"
        };
      }
      if (action === "nginx-preview") {
        const id = crypto.randomBytes(16).toString("hex");
        const receipt = {
          id,
          actor: input.actor,
          release: input.release,
          action: input.action,
          instance: input.instance,
          status: "preview",
          expiresAt: Date.now() / 1000 + 300,
          preview: { before: "fixture-private-configuration" }
        };
        receipts.set(id, receipt);
        return receipt;
      }
      const receipt = receipts.get(input.id);
      if (!receipt) throw new Error("fixture_unknown_receipt");
      assert.equal(input.actor, receipt.actor);
      if (action === "nginx-execute") {
        calls++;
        if (loseResponse) throw new Error("fixture_transport_lost");
        receipt.status = "success";
        receipt.progress = 100;
      }
      return receipt;
    };
    try {
      await Lock.init();
      await require("../../migrations/20261113_001_nginx_manager").up({ db: mongoose.connection.db });
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false }
      ]);
      await services.config.load();
      const actor = await User.create({
        name: "Nginx Admin",
        email: "nginx-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        emailVerification: { verified: true }
      });
      const reader = await User.create({
        name: "Nginx Reader",
        email: "nginx-reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        emailVerification: { verified: true },
        permissions: { admin: ["nginx.read", "capacity.read"] }
      });
      const req = { user: actor, ip: "127.0.0.1", get: () => "nginx fixture" },
        readReq = { ...req, user: reader };
      const complete = async id => {
        await until(async () => !["preview", "queued", "running"].includes((await Run.findById(id)).status), 20000);
        return Run.findById(id).lean();
      };
      await t.test("double admission creates one task and exactly one host operation", async () => {
        const plan = await manager.preview(req, "primary", { instance: "system", action: "reload" });
        await Promise.all([
          manager.execute(req, plan.id, { confirmed: true }),
          manager.execute(req, plan.id, { confirmed: true })
        ]);
        assert.equal((await complete(plan.id)).status, "success");
        assert.equal(calls, 1);
        await manager.execute(req, plan.id, { confirmed: true });
        assert.equal(calls, 1);
      });
      await t.test("audit outage blocks execution before any host mutation", async () => {
        const plan = await manager.preview(req, "primary", { instance: "system", action: "reload" });
        services.audit.record = async () => null;
        await assert.rejects(manager.execute(req, plan.id, { confirmed: true }), e => e.statusCode === 503);
        services.audit.record = original.audit;
        assert.equal((await Run.findById(plan.id)).status, "preview");
        assert.equal(calls, 1);
      });
      await t.test("expired or release-changed plans are rejected", async () => {
        const plan = await manager.preview(req, "primary", { instance: "system", action: "reload" });
        process.env.RELEASE_SHA = "c".repeat(40);
        await assert.rejects(manager.execute(req, plan.id, { confirmed: true }), e => e.statusCode === 409);
        process.env.RELEASE_SHA = "a".repeat(40);
        await Run.updateOne({ _id: plan.id }, { $set: { expiresAt: new Date(0) } });
        await assert.rejects(manager.execute(req, plan.id, { confirmed: true }), e => e.statusCode === 409);
      });
      await t.test("existing file drafts retain revision, isolate actors and reject paths", async () => {
        const value = { file: "c".repeat(24), revision: "d".repeat(64), content: "events {}\nhttp {}\n" };
        const saved = await manager.saveDraft(req, "primary", { instance: "system", revision: 0, value });
        assert.equal(saved.key, "file-" + value.file);
        assert.deepEqual(saved.value, value);
        await assert.rejects(
          manager.saveDraft(req, "primary", { instance: "system", revision: 0, value }),
          e => e.statusCode === 409
        );
        await assert.rejects(
          manager.saveDraft(req, "primary", {
            instance: "system",
            revision: 1,
            value: { ...value, file: "/etc/passwd" }
          }),
          e => e.statusCode === 400
        );
      });
      await t.test("syntax checks require write/read grants, retain file IDs and never execute a task", async () => {
        const body = {
          instance: "system",
          params: { file: "a".repeat(24), revision: "b".repeat(64), content: "events {}" }
        };
        const count = calls;
        assert.equal((await manager.validate(req, "primary", body)).valid, true);
        assert.equal(
          (
            await manager.validate(req, "primary", {
              ...body,
              params: { ...body.params, content: "invalid_directive;" }
            })
          ).valid,
          false
        );
        await assert.rejects(manager.validate(readReq, "primary", body), e => e.statusCode === 403);
        assert.equal(calls, count);
      });
      await t.test("private drafts enforce revision conflicts and reject duplicate creation", async () => {
        const value = {
          key: "fixture",
          domain: "fixture.invalid",
          upstream: "app",
          port: 80,
          timeout: 30,
          maxBodyMiB: 16
        };
        const draft = await manager.saveDraft(req, "primary", { instance: "system", revision: 0, value });
        assert.equal(draft.revision, 1);
        await assert.rejects(
          manager.saveDraft(req, "primary", { instance: "system", revision: 0, value }),
          e => e.statusCode === 409
        );
        const changed = await manager.saveDraft(req, "primary", {
          instance: "system",
          revision: 1,
          value: { ...value, timeout: 40 }
        });
        assert.equal(changed.revision, 2);
        await assert.rejects(
          manager.saveDraft(req, "primary", { instance: "system", revision: 1, value }),
          e => e.statusCode === 409
        );
        assert.equal(await Draft.countDocuments({ key: "fixture" }), 1);
      });
      await t.test("reader history omits configuration and cannot mutate or read logs", async () => {
        const page = await manager.history(readReq);
        assert.equal(JSON.stringify(page).includes("fixture-private-configuration"), false);
        assert.equal(
          JSON.stringify(await manager.detail(readReq, page.items[0].id)).includes("fixture-private-configuration"),
          false
        );
        await assert.rejects(
          manager.preview(readReq, "primary", { instance: "system", action: "reload" }),
          e => e.statusCode === 403
        );
        await assert.rejects(
          manager.logs(readReq, "primary", { instance: "system", source: "a".repeat(24) }),
          e => e.statusCode === 403
        );
      });
      await t.test("lost host acknowledgement becomes Unknown and is never automatically replayed", async () => {
        loseResponse = true;
        const plan = await manager.preview(req, "primary", { instance: "system", action: "reload" });
        await manager.execute(req, plan.id, { confirmed: true });
        assert.equal((await complete(plan.id)).status, "unknown");
        const before = calls;
        await manager.execute(req, plan.id, { confirmed: true });
        assert.equal(calls, before);
        loseResponse = false;
      });
      await t.test("existing backup/repair lock blocks host admission", async () => {
        await Lock.create({ _id: "backup", owner: "fixture", kind: "backup", expiresAt: new Date(Date.now() + 60000) });
        const plan = await manager.preview(req, "primary", { instance: "system", action: "reload" });
        const before = calls;
        await manager.execute(req, plan.id, { confirmed: true });
        assert.equal((await complete(plan.id)).status, "failed");
        assert.equal(calls, before);
        await Lock.deleteMany({});
      });
      await t.test(
        "shared live collector bounds sources, filters viewers and removes revoked subscriptions",
        async () => {
          const live = require("../../services/nginxLive"),
            Stream = require("../../models/NginxStream");
          const session = await services.auth.createSession(actor, { ip: "127.0.0.1", get: () => "nginx fixture" });
          const previousRun = bridge.run;
          const sourceIds = ["1", "2", "3"].map(x => x.repeat(24));
          let reads = 0,
            releaseCatalog;
          bridge.run = async (host, action, input) => {
            if (action === "nginx-sources") return { items: sourceIds.map(id => ({ id, kind: "access_log" })) };
            if (action === "nginx-logs") {
              reads++;
              return {
                lines: ["ok", "failed"],
                records: [{ status: 200 }, { status: 502 }],
                cursor: { file: "1:2", offset: reads }
              };
            }
            return previousRun(host, action, input);
          };
          const sockets = [];
          const socket = () => {
            const packets = [];
            const peer = {
              connected: true,
              data: {
                userId: String(actor._id),
                user: actor,
                adminAccessVerified: true,
                sessionInvalid: false,
                expiresAt: Date.now() + 60000,
                authToken: session.token
              },
              emit: (event, value) => packets.push({ event, value }),
              packets
            };
            sockets.push(peer);
            return peer;
          };
          const spec = (source, patch = {}) => ({ host: "primary", instance: "system", source, ...patch });
          try {
            const one = socket(),
              two = socket(),
              other = socket();
            await live.subscribe(one, spec(sourceIds[0]));
            await live.subscribe(two, spec(sourceIds[0], { status: "5xx" }));
            await live.subscribe(other, spec(sourceIds[1]));
            assert.equal(await Stream.countDocuments(), 2);
            await assert.rejects(live.subscribe(socket(), spec(sourceIds[2])), error => error.statusCode === 409);
            await live.tick();
            assert.equal(reads, 2);
            assert.deepEqual(one.packets.at(-1).value.lines, ["ok", "failed"]);
            assert.deepEqual(two.packets.at(-1).value.lines, ["failed"]);
            two.data.sessionInvalid = true;
            const before = two.packets.length;
            await live.tick();
            assert.equal(two.packets.length, before);
            live.stop();
            await Stream.deleteMany({});
            const admitted = await Promise.allSettled(
              Array.from({ length: 6 }, () => live.subscribe(socket(), spec(sourceIds[0])))
            );
            const count = admitted.filter(x => x.status === "fulfilled").length;
            assert.ok(count > 0 && count <= 4);
            for (const row of admitted.filter(x => x.status === "rejected"))
              assert.ok([409, 429].includes(row.reason.statusCode));
            for (let index = count; index < 4; index++) await live.subscribe(socket(), spec(sourceIds[0]));
            await assert.rejects(live.subscribe(socket(), spec(sourceIds[0])), error => error.statusCode === 429);
            live.stop();
            await Stream.deleteMany({});
            bridge.run = async (host, action, input) => {
              if (action === "nginx-sources") {
                await new Promise(resolve => {
                  releaseCatalog = resolve;
                });
                return { items: [{ id: sourceIds[0] }] };
              }
              return previousRun(host, action, input);
            };
            const departed = socket();
            const pending = live.subscribe(departed, spec(sourceIds[0]));
            await until(() => Boolean(releaseCatalog));
            live.unsubscribe(departed);
            releaseCatalog();
            await assert.rejects(pending, error => error.statusCode === 403);
            const rows = await Stream.find().lean();
            assert.equal(
              rows.some(row => Object.values(row.peers || {}).some(time => time > Date.now())),
              false
            );
          } finally {
            live.stop();
            bridge.run = previousRun;
            await Stream.deleteMany({});
          }
        }
      );
      await t.test("HTTP routes preserve reader grants, session and CSRF enforcement", async () => {
        server = createApp().listen(0, "127.0.0.1");
        await new Promise(resolve => server.once("listening", resolve));
        const session = await services.auth.createSession(reader, { ip: "127.0.0.1", get: () => "nginx fixture" });
        const client = await httpClient("http://127.0.0.1:" + server.address().port, session.token);
        assert.equal((await client.request("/api/admin/nginx/hosts")).status, 200);
        assert.equal((await client.request("/api/admin/nginx/hosts/primary/config?instance=system")).status, 403);
        assert.equal(
          (
            await client.request("/api/admin/nginx/hosts/primary/preview", "POST", {
              instance: "system",
              action: "reload"
            })
          ).status,
          403
        );
      });
    } finally {
      bridge.list = original.list;
      bridge.run = original.run;
      services.audit.record = original.audit;
      await services.systemTasks.stop();
      if (server) await new Promise(resolve => server.close(resolve));
      await services.realtimeCluster.stop();
      await services.cache.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousSha === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = previousSha;
      delete globalThis.configs;
    }
  }
);
