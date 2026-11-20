"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const services = require("../../services");
const realtime = require("../../services/realtime");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Profile = require("../../models/AdminAssistantProfile");
const Snapshot = require("../../models/AdminAssistantSnapshot");
const Usage = require("../../models/AdminAssistantUsage");
const Run = require("../../models/AdminAssistantRun");
const Settings = require("../../models/AdminAssistantSettings");
const SystemLog = require("../../models/SystemLog");
const limiter = require("../../middleware/rateLimit");
const usage = require("../../services/adminAssistantUsage");
const { httpClient, socketClient, until } = require("../helpers/core-client");
const { createProviderFixture } = require("../helpers/admin-assistant-provider-fixture");

test(
  "assistant v2: real HTTP/Mongo profiles, key-free tools, provider protocols, cancellation and budgets",
  { timeout: 180000 },
  async t => {
    const previousSha = process.env.RELEASE_SHA;
    process.env.RELEASE_SHA = require("node:child_process")
      .execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" })
      .trim();
    t.after(() => {
      if (previousSha === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = previousSha;
    });
    const uri = process.env.MONGO_URI || "";
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:(?:37441|27017)\/app_ci(?:_assistant_v2)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_assistant_v2" });
    await mongoose.connection.dropDatabase();
    const previousUrl = process.env.APP_URL,
      previousKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "isolated-legacy-environment-key";
    const fixture = await createProviderFixture();
    const server = createApp().listen(0, "127.0.0.1");
    const sockets = [];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" }
      ]);
      await services.config.load();
      await Promise.all([Profile.init(), Snapshot.init(), Usage.init(), Run.init(), Settings.init(), SystemLog.init()]);
      const password = "isolated-assistant-password";
      const users = await User.create(
        ["admin", "admin", "moderator", "user"].map((role, i) => ({
          username: "assistant_" + i,
          email: "assistant_" + i + "@example.invalid",
          name: "Assistant fixture",
          role,
          passwordHash: bcrypt.hashSync(password, 8),
          settings: { loginAlerts: false }
        }))
      );
      const sessions = await Promise.all(
        users.map(user => services.auth.createSession(user, { get: () => "assistant fixture", ip: "127.0.0.1" }))
      );
      const [owner, other, moderator, ordinary] = await Promise.all(
        sessions.map(session => httpClient(base, session.token))
      );
      const guest = await httpClient(base);
      realtime.init(server);
      const api = (client, path, method = "GET", body) =>
        client.request("/api/admin/core/assistant" + path, method, body);
      const ok = result => {
        assert.equal(result.status, 200, JSON.stringify(result.payload));
        return result.payload.data;
      };
      const profiles = {};
      let builtinConversation = "",
        apiConversation = "";
      const input = protocol => ({
        name: protocol,
        protocol,
        baseUrl: fixture.url + "/fixture/" + protocol + "/v1",
        model: "vendor/model:fixture",
        enabled: true,
        network: "trusted",
        authMode: protocol === "ollama" ? "none" : "key",
        apiKey: protocol === "ollama" ? "" : "fixture-provider-secret",
        dailyRequests: 100,
        dailyTokens: 0
      });
      t.beforeEach(() => limiter.reset());
      await t.test("Admin gate and CSRF block readers and unknown owners", async () => {
        for (const client of [moderator, ordinary, guest])
          assert.equal((await api(client, "/profiles")).status, client === guest ? 401 : 403);
        const response = await fetch(base + "/api/admin/core/assistant/profiles", {
          method: "POST",
          headers: {
            cookie: Object.entries(owner.jar)
              .map(([key, value]) => key + "=" + value)
              .join("; "),
            "content-type": "application/json"
          },
          body: JSON.stringify(input("ollama"))
        });
        assert.equal(response.status, 403);
        await response.arrayBuffer();
      });
      await t.test(
        "five protocol profiles preserve key boundaries and pass independent HTTP capability probes",
        async () => {
          for (const protocol of ["responses", "chat_completions", "anthropic", "gemini", "ollama"]) {
            limiter.reset();
            const saved = ok(await api(owner, "/profiles", "POST", input(protocol)));
            profiles[protocol] = saved;
            assert.equal(saved.model, "vendor/model:fixture");
            assert.equal(saved.apiKey, undefined);
            const row = await Profile.findById(saved.id).select("+apiKey").lean();
            if (protocol !== "ollama") {
              assert.match(row.apiKey, /^v1\./);
              assert.notEqual(row.apiKey, "fixture-provider-secret");
            }
            const probe = ok(await api(owner, "/profiles/" + saved.id + "/probe", "POST", {}));
            for (const name of ["chat", "json", "tools", "stream"])
              assert.equal(probe.results[name].ok, true, protocol + " " + name + " " + JSON.stringify(probe.results));
            assert.equal(probe.profile.capabilities.basis, "provider_probe");
            if (protocol === "ollama") assert.equal(fixture.state.headers.at(-1).authorization, undefined);
          }
          const result = ok(await api(owner, "/profiles"));
          assert.equal(result.profiles.length, 6);
          assert.doesNotMatch(JSON.stringify(result), /fixture-provider-secret|isolated-legacy-environment-key/);
          ok(await api(owner, "/profiles/" + profiles.chat_completions.id + "/default", "POST", {}));
          const settings = ok(await api(owner, "/settings"));
          assert.equal(settings.id, profiles.chat_completions.id);
          assert.equal(settings.legacy.keySource, "environment");
        }
      );
      await t.test("capability results remain independent when plain chat fails its contract", async () => {
        fixture.state.failPlainChat = true;
        try {
          const checked = ok(await api(owner, "/profiles/" + profiles.ollama.id + "/probe", "POST", {}));
          assert.equal(checked.results.chat.ok, false);
          for (const name of ["json", "tools", "stream"]) assert.equal(checked.results[name].ok, true, name);
        } finally {
          fixture.state.failPlainChat = false;
        }
        limiter.reset();
        ok(await api(owner, "/profiles/" + profiles.ollama.id + "/probe", "POST", {}));
      });
      await t.test("destination changes require a deliberate key and stale revisions cannot overwrite", async () => {
        const profile = profiles.chat_completions;
        assert.equal(
          (
            await api(owner, "/profiles/" + profile.id, "PUT", {
              ...input("chat_completions"),
              apiKey: "",
              baseUrl: fixture.url + "/different/v1",
              revision: 0
            })
          ).status,
          400
        );
        const updates = await Promise.all(
          [1, 2].map(n =>
            api(owner, "/profiles/" + profile.id, "PUT", {
              ...input("chat_completions"),
              apiKey: "",
              name: "Changed " + n,
              revision: 0
            })
          )
        );
        assert.deepEqual(updates.map(item => item.status).sort(), [200, 409]);
        const saved = await Profile.findById(profile.id).lean();
        assert.equal(saved.revision, 1);
        assert.equal((await api(owner, "/profiles/" + profile.id, "DELETE", { revision: 1 })).status, 409);
      });
      await t.test(
        "key-free chat, snapshot reports, owner isolation, comparisons, linked briefs and expiry",
        async () => {
          await SystemLog.create({
            time: new Date(),
            level: "error",
            message: "fixture-provider-secret error",
            path: "/api/example?token=hidden",
            requestId: "fixture-request"
          });
          const calls = fixture.state.calls;
          const chat = ok(
            await api(owner, "/chat", "POST", {
              mode: "builtin",
              message: "Redis cache lỗi",
              requestId: crypto.randomUUID()
            })
          );
          assert.equal(chat.mode, "builtin");
          assert.equal(chat.usage, null);
          assert(chat.documents.length > 0);
          assert(chat.workflows.some(flow => flow.topic === "redis"));
          builtinConversation = chat.conversationId;
          assert.equal(fixture.state.calls, calls);
          const first = ok(await api(owner, "/inspections", "POST", {}));
          const second = ok(await api(owner, "/inspections", "POST", {}));
          assert.doesNotMatch(
            JSON.stringify(first),
            /fixture-provider-secret|isolated-legacy-environment-key|token=hidden/
          );
          assert.equal(first.owner, undefined);
          assert(Array.isArray(first.groups));
          assert.equal((await api(other, "/inspections/" + first._id)).status, 404);
          assert.equal(ok(await api(other, "/inspections")).length, 0);
          const diff = ok(await api(owner, "/inspections/compare", "POST", { before: first._id, after: second._id }));
          assert(Array.isArray(diff.changes));
          assert.equal(
            (await api(other, "/inspections/compare", "POST", { before: first._id, after: second._id })).status,
            404
          );
          const brief = ok(
            await api(owner, "/inspections/" + first._id + "/brief", "POST", { title: "Observed cache incident" })
          );
          assert.equal(brief.evidenceLinks[0].verification, "system_snapshot");
          assert.equal(brief.baseline.checksCompleted, false);
          await Snapshot.updateOne({ _id: first._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
          assert.equal((await api(owner, "/inspections/" + first._id)).status, 404);
          assert.equal(fixture.state.calls, calls);
        }
      );
      await t.test("concurrent default selection, deletion and legacy settings retain a usable default", async () => {
        const candidate = ok(await api(owner, "/profiles", "POST", input("ollama")));
        const outcomes = await Promise.all([
          api(owner, "/profiles/" + candidate.id + "/default", "POST", {}),
          api(owner, "/profiles/" + candidate.id, "DELETE", { revision: 0 })
        ]);
        assert.equal(outcomes.filter(item => item.status === 200).length, 1);
        assert(outcomes.every(item => [200, 404, 409].includes(item.status)));
        const active = ok(await api(owner, "/settings"));
        if (active.id === candidate.id) {
          ok(await api(owner, "/profiles/" + profiles.responses.id + "/default", "POST", {}));
          ok(await api(owner, "/profiles/" + candidate.id, "DELETE", { revision: 0 }));
        }
        const legacy = ok(await api(owner, "/profiles")).profiles.find(item => item.id === "legacy");
        const writes = await Promise.all([
          api(owner, "/settings", "PUT", { enabled: false, model: "legacy-a", apiKey: "" }),
          api(owner, "/profiles/legacy", "PUT", {
            ...input("responses"),
            name: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            model: "legacy-b",
            network: "public",
            enabled: false,
            apiKey: "",
            revision: legacy.revision
          })
        ]);
        assert.deepEqual(writes.map(item => item.status).sort(), [200, 409]);
        assert.equal((await api(owner, "/settings")).status, 200);
      });
      await t.test("API calls are pinned, replayed once, sanitized and metered", async () => {
        const request = {
          profileId: profiles.ollama.id,
          mode: "api",
          message: "check fixture-provider-secret",
          requestId: crypto.randomUUID(),
          context: []
        };
        const calls = fixture.state.calls;
        const first = ok(await api(owner, "/chat", "POST", request));
        apiConversation = first.conversationId;
        const replay = ok(await api(owner, "/chat", "POST", request));
        assert.equal(first.conversationId, replay.conversationId);
        assert.equal(first.provider.id, profiles.ollama.id);
        assert.equal(fixture.state.calls, calls + 1);
        assert.equal((await api(owner, "/chat", "POST", { ...request, message: "different" })).status, 409);
        const beforeBlocked = fixture.state.calls;
        for (const conversationId of [builtinConversation, first.conversationId]) {
          const response = await api(owner, "/chat", "POST", {
            mode: "api",
            message: "Do not transfer old history",
            profileId: profiles.responses.id,
            conversationId,
            requestId: crypto.randomUUID()
          });
          assert.equal(response.status, 409);
          assert.equal(response.payload.messageKey, "admin_ai.context_changed");
        }
        assert.equal(fixture.state.calls, beforeBlocked);
        assert.doesNotMatch(JSON.stringify(fixture.state.requests.at(-1)), /fixture-provider-secret/);
        assert.equal((await api(other, "/conversations/" + first.conversationId)).status, 404);
        const rows = ok(await api(owner, "/usage")).rows;
        assert(rows.some(row => row.profile === profiles.ollama.id && row.inputTokens > 0));
        assert.equal(ok(await api(other, "/usage")).rows.length, 0);
      });
      await t.test(
        "structured repair uses the selected provider and a changed model invalidates capability evidence",
        async () => {
          const brief = ok(
            await api(owner, "/briefs", "POST", {
              kind: "bug",
              title: "Fixture source change",
              description: "Verify provider transport",
              actual: "Before",
              expected: "After"
            })
          );
          const patch = ok(
            await api(owner, "/briefs/" + brief._id + "/patches", "POST", {
              profileId: profiles.ollama.id,
              paths: ["admin-assets/js/audit-log.js"]
            })
          );
          assert.equal(patch.provider.id, profiles.ollama.id);
          assert.equal(patch.status, "proposed");
          assert.equal(patch.files.length, 1);
          const saved = ok(
            await api(owner, "/profiles/" + profiles.ollama.id, "PUT", {
              ...input("ollama"),
              model: "different:model",
              revision: 0
            })
          );
          assert.deepEqual(saved.capabilities, {});
          const callsBeforeRevision = fixture.state.calls;
          const blocked = await api(owner, "/chat", "POST", {
            mode: "api",
            profileId: saved.id,
            conversationId: apiConversation,
            message: "Old configuration history",
            requestId: crypto.randomUUID()
          });
          assert.equal(blocked.status, 409);
          assert.equal(blocked.payload.messageKey, "admin_ai.context_changed");
          assert.equal(fixture.state.calls, callsBeforeRevision);
          assert.equal(
            (
              await api(owner, "/briefs/" + brief._id + "/patches", "POST", {
                profileId: saved.id,
                paths: ["admin-assets/js/audit-log.js"]
              })
            ).status,
            409
          );
        }
      );
      await t.test(
        "real socket streaming masks split secrets and HTTP abort cancels generation without replay",
        async () => {
          const socket = await socketClient(base, sessions[0].token, realtime);
          sockets.push(socket);
          const requestId = crypto.randomUUID(),
            controller = new AbortController(),
            calls = fixture.state.calls;
          const body = {
            profileId: profiles.responses.id,
            mode: "api",
            stream: true,
            message: "stream sample",
            requestId,
            context: []
          };
          const pending = fetch(base + "/api/admin/core/assistant/chat", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-csrf-token": owner.jar.csrf_token,
              cookie: Object.entries(owner.jar)
                .map(([key, value]) => key + "=" + value)
                .join("; ")
            },
            body: JSON.stringify(body),
            signal: controller.signal
          })
            .then(response => response.json())
            .catch(error => error);
          await until(
            () =>
              socket.events.some(([name, data]) => name === "admin:assistant:stream" && data.requestId === requestId),
            15000
          );
          const updates = socket.events.filter(
            ([name, data]) => name === "admin:assistant:stream" && data.requestId === requestId
          );
          assert.doesNotMatch(JSON.stringify(updates), /fixture-provider-secret/);
          assert.match(JSON.stringify(updates), /REDACTED/);
          controller.abort();
          await pending;
          await until(
            async () => (await Run.findById(String(users[0]._id) + ":" + requestId).lean())?.status === "cancelled",
            10000
          );
          assert.equal((await api(owner, "/chat", "POST", body)).status, 409);
          assert.equal(fixture.state.calls, calls + 1);
          await until(() => fixture.state.closedStreams > 0, 5000);
        }
      );
      await t.test(
        "unreadable keys and missing defaults keep built-in assistance available without provider fallback",
        async () => {
          const candidate = ok(
            await api(owner, "/profiles", "POST", { ...input("responses"), name: "Unreadable key fixture" })
          );
          await Profile.updateOne({ _id: candidate.id }, { $set: { apiKey: "v1.invalid.ciphertext" } });
          const listed = ok(await api(owner, "/profiles")).profiles.find(item => item.id === candidate.id);
          assert.equal(listed.keyError, true);
          assert.equal(listed.configured, false);
          assert.equal(
            (
              await api(owner, "/profiles/" + candidate.id, "PUT", {
                ...input("responses"),
                apiKey: "",
                baseUrl: fixture.url + "/changed/v1",
                revision: 0
              })
            ).status,
            400
          );
          ok(await api(owner, "/profiles/" + candidate.id + "/default", "POST", {}));
          const calls = fixture.state.calls;
          assert.equal(ok(await api(owner, "/settings")).keyError, true);
          assert.equal((await api(owner, "/chat", "POST", { mode: "api", message: "no fallback" })).status, 409);
          assert.equal(
            ok(
              await api(owner, "/chat", "POST", {
                mode: "builtin",
                message: "Redis cache",
                requestId: crypto.randomUUID()
              })
            ).mode,
            "builtin"
          );
          ok(
            await api(owner, "/briefs", "POST", {
              kind: "bug",
              title: "Key-free brief",
              description: "Provider key is unreadable"
            })
          );
          await Settings.updateOne(
            { _id: "openai" },
            { $set: { defaultProfile: String(new mongoose.Types.ObjectId()) } }
          );
          assert.equal(ok(await api(owner, "/profiles")).defaultMissing, true);
          assert.equal(ok(await api(owner, "/settings")).enabled, false);
          assert.equal((await api(owner, "/chat", "POST", { mode: "api", message: "no fallback again" })).status, 409);
          limiter.reset();
          assert.equal(
            ok(
              await api(owner, "/chat", "POST", { mode: "builtin", message: "Sao lưu", requestId: crypto.randomUUID() })
            ).mode,
            "builtin"
          );
          assert.equal(fixture.state.calls, calls);
          ok(await api(owner, "/profiles/" + profiles.responses.id + "/default", "POST", {}));
        }
      );
      await t.test(
        "daily budgets admit one concurrent request and preserve conservative crash reservations",
        async () => {
          const profile = { id: "budget-fixture", dailyRequests: 1, dailyTokens: 0 };
          const req = { user: users[0] };
          const attempts = await Promise.allSettled(Array.from({ length: 6 }, () => usage.reserve(req, profile, 100)));
          assert.equal(attempts.filter(item => item.status === "fulfilled").length, 1);
          const lease = attempts.find(item => item.status === "fulfilled").value;
          await Usage.updateOne(
            { _id: lease.id },
            { $set: { ["leases." + lease.token + ".until"]: Date.now() - 1000 } }
          );
          await assert.rejects(usage.reserve(req, profile, 100), error => error.statusCode === 429);
          const row = await Usage.findById(lease.id).lean();
          assert.equal(row.reservedTokens, 0);
          assert.equal(row.chargedTokens, 100);
          assert.equal(row.unknownUsage, 1);
        }
      );
    } finally {
      for (const socket of sockets) socket.ws.close();
      realtime.close();
      server.closeAllConnections();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await fixture.close();
      await services.cache?.close?.();
      await require("../../services/realtimeCluster").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousKey;
    }
  }
);
