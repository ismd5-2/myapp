"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const { Client, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const createApp = require("../../app");
const User = require("../../models/User");
const Task = require("../../models/SystemTask");
const Audit = require("../../models/AuditLog");
const { Client: Registration, Flow, Policy } = require("../../models/Mcp");
const services = require("../../services");
const audit = require("../../services/audit");
const Session = require("../../models/AuthSession");
const Device = require("../../models/AdminTrustedDevice");
const { httpClient, socketClient, until } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const oauth = require("../../services/mcp/oauth");

const admin = "/api/admin/core/mcp";
const callback = "https://app.example.invalid/callback";
const secret = () => randomBytes(32).toString("base64url");
const otherId = () => new mongoose.Types.ObjectId().toString();
const name = "Private client";
const post = (url, fields) => fetch(url, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });

async function connect(endpoint, access) {
  const client = new Client(
    { name: "ismd5-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } }, logger: {} }
  );
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { Authorization: "Bearer " + access } },
    fetch: (url, init) => {
      assert.equal(String(url), endpoint);
      return fetch(url, { ...init, redirect: "error" });
    }
  });
  await client.connect(transport, { timeout: 5000 });
  return client;
}
function rpc(endpoint, token, method, params = {}, headers = {}) {
  return fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-protocol-version": "2025-11-25",
      ...headers
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
}
for (const platform of ["many", false, true, "ops"])
  test(
    platform === "many"
      ? "MCP keeps legacy clients and admits concurrent registrations beyond twelve for one owner"
      : platform === "ops"
        ? "Advanced MCP controls and proposals on an independent server"
        : platform
          ? "MCP platform from registered client to source services"
          : "MCP enforces device-bound consent, per-task grants, read-only tools, rotation and redacted audit",
    {
      timeout: 90000,
      skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci MongoDB"
    },
    async t => {
      // Each app fixture has its own database and HTTP limiter lifetime. All
      // of its requests still share the normal IP, Auth and Mongo quota checks.
      t.after(() => require("../../middleware/rateLimit").reset());
      // Drop only at teardown. Dropping a just-opened database races Mongoose index creation.
      const fixture = platform === "ops" ? "operations" : platform ? "platform" : "legacy";
      await mongoose.connect(process.env.MONGO_URI, {
        dbName: "app_ci_mcp_" + fixture + "_" + randomBytes(8).toString("hex")
      });
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const server = createApp().listen(0, "127.0.0.1");
      services.realtime.init(server);
      const sockets = [];
      try {
        await new Promise(resolve => server.once("listening", resolve));
        await Promise.all([Registration.init(), Policy.init(), Flow.init()]);
        const base = "http://127.0.0.1:" + server.address().port;
        globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
        const endpoint = base + "/mcp";
        const anonymous = await rpc(endpoint, "invalid", "tools/list");
        assert.equal(anonymous.status, 401);
        assert.ok(anonymous.headers.get("www-authenticate").includes(base + oauth.metadataPath));
        const metadata = await (await fetch(base + oauth.metadataPath)).json();
        assert.equal(metadata.resource, endpoint);
        const issuer = await (await fetch(base + oauth.authorizationPath)).json();
        assert.deepEqual(issuer.code_challenge_methods_supported, ["S256"]);
        assert.equal(issuer.issuer, base);
        assert.equal((await fetch(endpoint)).status, 405);
        assert.equal(
          (await rpc(endpoint, secret(), "tools/list", {}, { origin: "https://foreign.invalid" })).status,
          403
        );
        assert.equal(
          (
            await fetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ a: "x".repeat(16500) })
            })
          ).status,
          413
        );

        const roles = {
          owner: ["mcp.write", "tasks.read", "jobs.read"],
          reader: ["mcp.read"],
          operator: [
            "secrets.write",
            "mcp.write",
            "system.write",
            "notifications.write",
            "audit.read",
            "updates.read",
            "addons.manage"
          ],
          helpdesk: ["support.write", "mcp.read", "mcp.write", "system.write"],
          triage: [
            "updates.read",
            "tasks.read",
            "loadbalancer.read",
            "system.read",
            "capacity.read",
            "notifications.write",
            "features.read",
            "features.write",
            "mcp.read",
            "mcp.write",
            "incidents.read",
            "incidents.write",
            "system.write"
          ],
          recoveryReader: [
            "mcp.write",
            "mcp.read",
            "backups.read",
            "backups.verify",
            "system.read",
            "updates.read",
            "tasks.read",
            "capacity.read",
            "loadbalancer.read"
          ],
          reviewer: [
            "mcp.write",
            "tasks.read",
            "tasks.actions",
            "backups.read",
            "backups.verify",
            "notifications.write"
          ],
          mika: [
            "mcp.write",
            "android.read",
            "android.write",
            "mika.read",
            "mika.pair",
            "mika.run",
            "mika.approve",
            "mika.schedule",
            "mika.cancel"
          ],
          none: []
        };
        const people = {};
        for (const [username, grants] of Object.entries(roles)) {
          const user = await User.create({
            name: username,
            username: "mcp_" + username,
            email: username + "@example.invalid",
            passwordHash: "unused",
            permissions: { admin: grants },
            settings: { loginAlerts: false }
          });
          const { token } = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "MCP test" });
          const { request } = await httpClient(base, token);
          people[username] = { user, token, call: (path = "", method, body) => request(admin + path, method, body) };
        }
        const { owner, reader, operator, none } = people;
        assert.equal((await none.call()).status, 403);
        assert.equal((await reader.call()).payload.data.canManage, false);
        assert.equal((await reader.call("/clients", "POST", {})).status, 403);
        const {
          payload: { data: initial }
        } = await operator.call();
        assert.equal(initial.enabled, false);
        assert.equal(initial.endpoint, endpoint);
        const enable = { enabled: true, revision: initial.revision };
        assert.equal((await operator.call("/policy", "PUT", enable)).status, 403);
        for (const p of [owner, operator]) await approve(p.token);
        assert.equal((await owner.call("/policy", "PUT", enable)).status, 403);
        const socket = await socketClient(base, reader.token, services.realtime);
        sockets.push(socket);
        assert.equal((await operator.call("/policy", "PUT", enable)).status, 200);
        await until(() => socket.events.some(([event]) => event === "mcp:changed"));
        assert.equal((await operator.call("/policy", "PUT", enable)).status, 409);
        const id = otherId();
        const task = await Task.create({
          actor: owner.user._id,
          category: "application",
          kind: "core.job",
          source: "core-job",
          sourceNamespace: "core-job",
          sourceId: id,
          resourceType: "core-job",
          resourceId: id,
          title: "PRIVATE_TASK_TITLE",
          errorMessage: "PRIVATE_TASK_ERROR",
          metadata: { email: "sensitive@example.invalid" },
          status: "running",
          progress: 60,
          progressMode: "determinate",
          isTerminal: false,
          stale: false
        });
        const taskId = String(task._id);
        const fields = { name, redirectUri: callback, tool: "task_status", taskId };
        const system = { name, redirectUri: callback, tool: "system_health" };
        const register = (person, data) => person.call("/clients", "POST", data);
        assert.equal((await register(owner, { ...fields, taskId: otherId() })).status, 404);
        assert.equal((await register(owner, system)).status, 403);
        assert.equal(
          (await register(owner, { ...fields, redirectUri: "http://example.invalid/callback" })).status,
          400
        );
        if (platform === "many") {
          const existing = Array.from({ length: 12 }, (_, slot) => ({
            ...system,
            slot,
            name: "Legacy " + slot,
            owner: operator.user._id,
            _id: "mcpc_" + secret(),
            generation: secret(),
            origin: base
          }));
          await Registration.insertMany(existing);
          const added = await Promise.all(
            Array.from({ length: 5 }, (_, i) => register(operator, { ...system, name: "New " + i }))
          );
          assert.deepEqual(
            added.map(r => r.status),
            Array(5).fill(201)
          );
          const entries = added.map(r => r.payload.data);
          const info = (await operator.call()).payload.data;
          assert.equal(Object.hasOwn(info, "limit"), false);
          assert.equal(info.clients.length, 17);
          assert.equal(new Set(info.clients.map(c => c.id)).size, 17);
          for (const c of existing) assert.ok(info.clients.some(x => x.id === c._id));
          for (const c of entries) assert.ok(info.clients.some(x => x.id === c.id));
          assert.equal((await owner.call()).payload.data.clients.length, 0);
          assert.equal((await owner.call("/clients/" + entries[0].id, "DELETE")).status, 404);
          const dashboard = (await operator.call("/dashboard")).payload.data;
          assert.equal(dashboard.apps.length, 17);
          const last = entries.at(-1).id;
          await Registration.updateOne(
            { _id: last },
            { $set: { perMinute: 1, requests: [new Date()], validUntil: new Date(Date.now() + 3600000) } }
          );
          const report = await require("../../services/mcp/report").observe(
            { kind: "connections", origin: base },
            operator.user
          );
          assert.equal(report.metrics.nearLimit, 1);
          const review = await require("../../services/mcp/observations").tools.permission_review.read(
            operator.user,
            {},
            Date.now()
          );
          assert.equal(review.registered, 17);
          assert.equal(review.expiring, 1);
          assert.equal(review.noDeadline, 16);
          assert.equal((await operator.call("/clients/" + last + "/pause", "POST", {})).status, 200);
          assert.equal((await operator.call("/clients/" + last, "DELETE")).status, 200);
          assert.equal((await operator.call()).payload.data.clients.length, 16);
          assert.equal((await Registration.findById(existing[0]._id).lean()).slot, 0);
          assert.equal((await register(operator, system)).status, 201);
          return;
        }
        const created = await register(owner, fields);
        assert.equal(created.status, 201);
        const app = created.payload.data;
        assert.equal((await operator.call()).payload.data.clients.length, 0);
        assert.equal((await operator.call("/clients/" + app.id + "/revoke", "POST", {})).status, 404);
        assert.equal((await owner.call()).payload.data.clients[0].taskId, taskId);

        const authorize = async (client = app, overrides = {}) => {
          const verifier = secret(),
            state = secret();
          const query = {
            response_type: "code",
            client_id: client.id,
            redirect_uri: callback,
            scope: client.scope,
            resource: endpoint,
            code_challenge: createHash("sha256").update(verifier).digest("base64url"),
            code_challenge_method: "S256",
            state,
            ...overrides
          };
          const response = await fetch(issuer.authorization_endpoint + "?" + new URLSearchParams(query), {
            redirect: "manual"
          });
          return {
            verifier,
            state,
            request: response.headers.get("location")?.split("#mcp-request=")[1],
            status: response.status
          };
        };
        assert.equal((await authorize(app, { redirect_uri: "https://other.invalid/" })).status, 400);
        assert.equal((await authorize(app, { scope: "mcp.system.health.read" })).status, 400);
        assert.equal((await authorize(app, { resource: base })).status, 400);
        const decide = (person, request, accept) => person.call("/consent/decide", "POST", { request, accept });
        const declined = await authorize();
        assert.equal(declined.status, 303);
        assert.equal((await decide(operator, declined.request, true)).status, 404);
        const refusal = await decide(owner, declined.request, false);
        assert.equal(new URL(refusal.payload.data.redirect).searchParams.get("error"), "access_denied");
        assert.equal((await decide(owner, declined.request, true)).status, 404);

        async function issue(person = owner, client = app) {
          const { verifier, state, request } = await authorize(client);
          const info = await person.call("/consent/inspect", "POST", { request });
          assert.equal(info.payload.data.client.id, client.id);
          const approved =
            client.durationHours !== 8
              ? await person.call("/consent/decide", "POST", {
                  request,
                  accept: true,
                  background: true,
                  ...(client.tool !== "bundle" ? { independent: true } : {})
                })
              : await decide(person, request, true);
          assert.equal(approved.status, 200);
          const dest = new URL(approved.payload.data.redirect);
          assert.equal(dest.origin + dest.pathname, callback);
          assert.equal(dest.searchParams.get("state"), state);
          assert.equal(dest.searchParams.get("iss"), base);
          const exchange = {
            grant_type: "authorization_code",
            code: dest.searchParams.get("code"),
            client_id: client.id,
            redirect_uri: callback,
            code_verifier: verifier,
            resource: endpoint
          };
          assert.equal((await post(issuer.token_endpoint, { ...exchange, code_verifier: secret() })).status, 400);
          const response = await post(issuer.token_endpoint, exchange);
          assert.equal(response.status, 200);
          const data = await response.json();
          assert.equal(data.expires_in, 300);
          assert.equal(data.scope, client.scope);
          return { ...data, exchange };
        }
        const cookies = await httpClient(base, owner.token);
        const ambient = {
          cookie: Object.entries(cookies.jar)
            .map(([k, v]) => k + "=" + v)
            .join("; "),
          "content-type": "application/json"
        };
        assert.equal((await fetch(endpoint, { method: "POST", headers: ambient, body: "{}" })).status, 401);
        assert.equal(
          (await fetch(base + admin + "/clients", { method: "POST", headers: ambient, body: JSON.stringify(fields) }))
            .status,
          403
        );
        // Simulate an existing registration created before pause and per-app limits.
        await Registration.updateOne({ _id: app.id }, { $unset: { paused: 1, perMinute: 1 } });
        assert.equal((await owner.call()).payload.data.clients[0].perMinute, 30);
        const first = await issue();
        const call = (token, method, params) => rpc(endpoint, token, method, params);
        if (platform) {
          async function controls(action, who = operator) {
            const { revision, operationsRevision } = (await operator.call()).payload.data;
            return who.call("/control", "PUT", { action, revision, operationsRevision });
          }
          if (platform === "ops") {
            await t.test("Advanced scopes are opt-in and cannot survive a control change", async t => {
              const account = people.recoveryReader;
              await approve(account.token);
              const options = {
                name,
                redirectUri: callback,
                tool: "bundle",
                tools: ["backup_recovery_readiness", "deployment_verify"],
                boundary: "test",
                validMinutes: 60
              };
              assert.equal((await register(account, options)).status, 403);
              assert.equal((await controls("enableOps", owner)).status, 403);
              assert.equal((await controls("enableOps")).status, 200);
              assert.equal((await register(account, { ...options, boundary: "production" })).status, 400);
              const row = await register(account, options);
              assert.equal(row.status, 201);
              const grant = await issue(account, row.payload.data);
              t.mock.method(require("../../services/disasterRecovery"), "status", async opts => {
                assert.equal(opts.readOnly, true);
                return {
                  local: { latest: { id: "hidden-id" }, verified: false },
                  offsite: { enabled: false }
                };
              });
              const sdk = await connect(endpoint, grant.access_token);
              try {
                const report = await sdk.callTool({ name: "backup_recovery_readiness", arguments: {} });
                assert.equal(report.structuredContent.local.state, "untested");
                assert(!JSON.stringify(report).includes("hidden-id"));
                t.mock.method(require("../../services/systemUpdates"), "run", async () => ({
                  repositoryId: 33,
                  repository: "demo/repo",
                  runs: [{ repositoryId: 33, repository: "demo/repo", runId: 77, attempt: 2, sha: "a".repeat(40) }]
                }));
                t.mock.method(require("../../services/githubRepository"), "current", async () => ({
                  repositoryId: 33,
                  repository: "demo/repo"
                }));
                t.mock.method(require("../../services/health"), "ready", () => ({
                  timestamp: new Date(0).toISOString(),
                  ready: true
                }));
                const args = { runId: 77, attempt: 2 };
                const viaSdk = await sdk.callTool({ name: "deployment_verify", arguments: args });
                const preview = await account.call("/clients/" + row.payload.data.id + "/preview", "POST", {
                  tool: "deployment_verify",
                  arguments: args
                });
                assert.equal(preview.status, 200);
                assert.equal(viaSdk.structuredContent.expectedSha, "a".repeat(40));
                assert.equal(viaSdk.structuredContent.ready, null);
                assert.deepEqual(preview.payload.data.result, viaSdk.structuredContent);
              } finally {
                await sdk.close();
              }
              assert.equal((await controls("disableOps")).status, 200);
              assert.equal((await call(grant.access_token, "tools/list")).status, 401);
              assert.equal((await controls("enableOps")).status, 200);
              assert.equal((await call(grant.access_token, "tools/list")).status, 401);
              assert.equal((await controls("disableOps")).status, 200);
            });
            await t.test(
              "Only an unchanged incident episode can be acknowledged once using fresh Admin approval",
              async t => {
                const account = people.triage;
                await approve(account.token);
                const Incident = require("../../models/Incident");
                const Event = require("../../models/IncidentEvent");
                const item = await Incident.create({ fingerprint: "PRIVATE_episode", title: "PRIVATE_issue" });
                t.after(async () => {
                  await Event.deleteMany({ incident: item._id });
                  await item.deleteOne();
                });
                const tool = "incident_acknowledge_request",
                  parameters = { incidentId: String(item._id) };
                const options = { name, redirectUri: callback, tool, parameters };
                assert.equal((await controls("enableOps")).status, 200);
                assert.equal((await register(account, options)).status, 403);
                const change = async enabled => {
                  const { operationsRevision, actions } = (await account.call()).payload.data;
                  return account.call("/action", "PUT", {
                    name: tool,
                    previous: actions.find(r => r.name === tool).revision,
                    operationsRevision,
                    enabled
                  });
                };
                assert.equal((await change(true)).status, 200);
                assert.equal(
                  (await register(account, { ...options, parameters: { ...parameters, status: "resolved" } })).status,
                  400
                );
                const request = async () => {
                  const r = await register(account, options);
                  assert.equal(r.status, 201);
                  const grant = await issue(account, r.payload.data);
                  const sdk = await connect(endpoint, grant.access_token);
                  try {
                    const ask = () => sdk.callTool({ name: tool, arguments: { eventId: "event-1" } });
                    const proposal = (await ask()).structuredContent;
                    assert.equal(proposal.state, "pending");
                    assert.deepEqual((await ask()).structuredContent, proposal);
                    const path = "/approvals/" + proposal.id;
                    const queue = (await account.call("/approvals")).payload.data.items;
                    assert.ok(queue.some(row => row.id === proposal.id && row.preview.episode === 1));
                    assert.doesNotMatch(JSON.stringify(queue), /PRIVATE_/);
                    return () => account.call(path, "POST", { accept: true });
                  } finally {
                    await sdk.close();
                  }
                };
                const stale = await request();
                await Incident.updateOne({ _id: item._id }, { $set: { status: "investigating" } });
                assert.equal((await stale()).status, 409);
                const accept = await request();
                assert.deepEqual((await Promise.all([accept(), accept()])).map(r => r.status).sort(), [200, 409]);
                const after = await Incident.findById(item._id).lean();
                assert.equal(after.status, "investigating");
                assert.equal(after.acknowledgement.episode, 1);
                assert.equal(await Event.countDocuments({ incident: item._id, type: "acknowledged" }), 1);
                assert.equal((await register(account, options)).status, 409);
                assert.equal((await change(false)).status, 200);
                assert.equal((await controls("disableOps")).status, 200);
              }
            );
            await t.test(
              "Feature reviews bind the exact revision, retain a native handoff and never apply changes",
              async t => {
                const who = people.triage,
                  model = require("../../models/FeatureFlag");
                const flag = await model.create({ key: "mcp-review", name: "PRIVATE_flag", enabled: false });
                t.after(() => flag.deleteOne());
                const tool = "feature_change_request";
                assert.equal((await controls("enableOps")).status, 200);
                const { operationsRevision } = (await who.call()).payload.data;
                assert.equal(
                  (await who.call("/action", "PUT", { operationsRevision, name: tool, enabled: true, previous: null }))
                    .status,
                  200
                );
                const flags = await require("../../services/mcp/catalog").read(
                  who.user,
                  { tool: "feature_flag_status", owner: who.user._id },
                  {}
                );
                const flagRef = flags.items.find(f => f.revision === 0).ref;
                const submit = async revision => {
                  const registered = await register(who, {
                    name,
                    redirectUri: callback,
                    tool,
                    parameters: { flagRef, enabled: true, revision }
                  });
                  assert.equal(registered.status, 201);
                  const grant = await issue(who, registered.payload.data);
                  const sdk = await connect(endpoint, grant.access_token);
                  try {
                    const r = await sdk.callTool({ name: tool, arguments: { eventId: "review" } });
                    const path = "/approvals/" + r.structuredContent.id;
                    return () => who.call(path, "POST", { accept: true });
                  } finally {
                    await sdk.close();
                  }
                };
                const stale = await submit(0);
                await model.updateOne({ _id: flag._id }, { $inc: { revision: 1 } });
                assert.equal((await stale()).status, 409);
                const accept = await submit(1);
                assert.equal((await accept()).payload.data.state, "reviewed");
                assert.equal((await model.findById(flag._id).lean()).enabled, false);
                assert.equal((await controls("disableOps")).status, 200);
              }
            );
            await t.test(
              "Support handoff binds an open ticket, rejects a stale preview and never edits the ticket",
              async t => {
                const who = people.helpdesk;
                await approve(who.token);
                const Ticket = require("../../models/SupportTicket");
                const item = await Ticket.create({
                  subject: "PRIVATE_support",
                  category: "access",
                  priority: "urgent"
                });
                t.after(() => item.deleteOne());
                const tool = "support_triage_request";
                assert.equal((await controls("enableOps")).status, 200);
                const { operationsRevision } = (await who.call()).payload.data;
                assert.equal(
                  (await who.call("/action", "PUT", { operationsRevision, name: tool, enabled: true, previous: null }))
                    .status,
                  200
                );
                // The snapshot belongs to the registration. A changed ticket needs fresh consent.
                const submit = async eventId => {
                  const row = await register(who, {
                    name,
                    redirectUri: callback,
                    tool,
                    parameters: { ticketId: String(item._id) }
                  });
                  assert.equal(row.status, 201);
                  const grant = await issue(who, row.payload.data);
                  const sdk = await connect(endpoint, grant.access_token);
                  try {
                    const ask = () => sdk.callTool({ name: tool, arguments: { eventId } });
                    const proposal = (await ask()).structuredContent;
                    assert.equal(proposal.state, "pending");
                    assert.deepEqual((await ask()).structuredContent, proposal);
                    assert.doesNotMatch(JSON.stringify(proposal), /PRIVATE_support/);
                    // Another event while a proposal is pending must stay a valid, redacted SDK result.
                    const rejected = await sdk.callTool({ name: tool, arguments: { eventId: "competing" } });
                    assert.equal(rejected.isError, true);
                    assert.deepEqual(rejected.content, [{ type: "text", text: "unavailable" }]);
                    return () => who.call("/approvals/" + proposal.id, "POST", { accept: true });
                  } finally {
                    await sdk.close();
                  }
                };
                try {
                  const stale = await submit("old");
                  await Ticket.updateOne({ _id: item._id }, { $set: { priority: "normal" } });
                  assert.equal((await stale()).status, 409);
                  const before = await Ticket.findById(item._id).lean();
                  const accept = await submit("current");
                  assert.equal((await accept()).payload.data.state, "reviewed");
                  assert.equal((await accept()).status, 409);
                  assert.deepEqual(await Ticket.findById(item._id).lean(), before);
                } finally {
                  assert.equal((await controls("disableOps")).status, 200);
                }
              }
            );
            await t.test("Competing event consumers keep an uncertain delivery and do not replay it", async t => {
              const subject = people.triage;
              const args = {
                channel: "notifyvn",
                revision: null,
                quietFrom: 0,
                quietUntil: 0,
                recovery: true,
                background: true,
                hold: 0,
                threshold: 90,
                cooldown: 10
              };
              assert.equal((await subject.call("/watch/cpu", "PUT", args)).status, 409);
              await controls("enableOps");
              assert.equal(
                (await subject.call("/watch/cpu", "PUT", { ...args, url: "https://example.invalid" })).status,
                400
              );
              assert.equal((await subject.call("/watch/cpu", "PUT", args)).status, 200);
              const automation = require("../../services/mcp/automation");
              const { Agent } = require("../../models/Mcp");
              const signal = t.mock.method(require("../../services/mcp/signals"), "observe", async () => ({
                value: 95,
                at: Date.now(),
                source: "test",
                bad: true
              }));
              const notify = t.mock.method(require("../../services/notifyVn"), "send", async () => {
                throw Error("response lost");
              });
              await Promise.all([automation.tick(), automation.tick()]);
              assert.equal(notify.mock.callCount(), 1);
              const view = async () => (await subject.call("/watch")).payload.data.items.find(r => r.name === "cpu");
              assert.equal((await view()).history[0].delivery, "unknown");
              const due = () => Agent.updateOne({ kind: "watch:cpu" }, { $set: { nextAt: new Date(0) } });
              await due();
              await automation.tick();
              assert.equal(notify.mock.callCount(), 1);
              signal.mock.mockImplementation(async () => ({ value: 12, at: Date.now(), source: "test", bad: false }));
              await due();
              await automation.tick();
              assert.equal(notify.mock.callCount(), 2);
              assert.equal((await view()).history[0].status, "recovered");
              await controls("disableOps");
              assert.equal((await Agent.findOne({ kind: "watch:cpu" })).enabled, false);
            });
            await t.test(
              "Release checklist survives worker restart, decision races and an emergency shutdown",
              async t => {
                const who = people.triage;
                const { Agent } = require("../../models/Mcp");
                const flows = require("../../services/mcp/flows"),
                  evidence = require("../../services/mcp/evidence"),
                  catalog = require("../../services/mcp/catalog");
                const body = {
                  revision: null,
                  background: true,
                  config: { steps: flows.template, threshold: 2, channel: "notifyvn" }
                };
                assert.equal((await who.call("/flow", "PUT", body)).status, 403);
                assert.equal((await controls("enableOps")).status, 200);
                assert.equal((await operator.call("/flow")).status, 403);
                const example = await who.call("/flow/preview", "POST", { config: body.config, example: "regression" });
                assert.equal(example.status, 200);
                assert.equal(example.payload.data.result, "regression");
                assert.equal(await Agent.countDocuments({ kind: "flow:release" }), 0);
                assert.equal((await who.call("/flow", "PUT", body)).status, 200);
                assert.equal((await who.call("/flow", "PUT", body)).status, 409);
                const now = Date.now(),
                  sha = "a".repeat(40);
                await Agent.updateOne({ kind: "flow:release" }, { $set: { started: new Date(now - 3600000) } });
                const source = {
                  repositoryId: 9,
                  repository: "demo/repo",
                  historyObservedAt: now / 1000,
                  runs: [
                    {
                      repositoryId: 9,
                      repository: "demo/repo",
                      status: "completed",
                      runId: 119,
                      attempt: 2,
                      sha,
                      assessment: { eligibleHistory: true, observedAt: new Date(now - 1800000).toISOString() }
                    }
                  ]
                };
                t.mock.method(evidence, "production", async () => source);
                const read = t.mock.method(catalog, "read", async (u, client, args) => {
                  assert.equal(args.runId, 119);
                  assert.equal(args.attempt, 2);
                  if (client.tool === "deployment_verify")
                    return { state: "verified", expectedSha: sha, expectedReporters: 2, matchedReporters: 2 };
                  return {
                    item: { success: true, sha },
                    before: { ratePct: 1, samples: 10, reporters: 2 },
                    after: { ratePct: 6, samples: 20, reporters: 2 }
                  };
                });
                const notify = t.mock.method(require("../../services/notifyVn"), "send", async () => {
                  throw Error("lost");
                });
                const view = async () => (await who.call("/flow")).payload.data;
                await Promise.all([flows.tick(), flows.tick()]);
                const latest = await view(),
                  entry = latest.history[0];
                assert.equal(entry.pending, true);
                assert.equal(entry.delivery, "unknown");
                const due = () => Agent.updateOne({ kind: "flow:release" }, { $set: { nextAt: new Date(0) } });
                await due();
                await flows.tick();
                assert.equal(notify.mock.callCount(), 1);
                assert.equal(read.mock.callCount(), 2);
                const answer = () =>
                  who.call("/flow/decision", "POST", {
                    revision: latest.revision,
                    receipt: entry.receipt,
                    accept: true
                  });
                source.runs.unshift({ status: "in_progress", runId: 120 });
                assert.equal((await answer()).status, 409);
                assert.equal((await view()).history[0].pending, true);
                source.runs.shift();
                assert.deepEqual((await Promise.all([answer(), answer()])).map(r => r.status).sort(), [200, 409]);
                await due();
                await flows.tick();
                assert.equal(notify.mock.callCount(), 1);
                assert.equal((await view()).history[0].decision, "reviewed");
                assert.equal((await who.call("/flow/" + latest.revision, "DELETE")).status, 200);
                const stopped = await view();
                assert.equal((await who.call("/flow", "PUT", { ...body, revision: stopped.revision })).status, 200);
                const revision = await view();
                assert.equal(revision.version, 2);
                assert.equal(revision.history[0].version, 1);
                assert.equal((await controls("haltAll")).status, 200);
                assert.equal((await Agent.findOne({ kind: "flow:release" })).enabled, false);
                assert.equal((await controls("releaseHalt")).status, 200);
                assert.equal((await who.call("/flow")).status, 403);
              }
            );
            return;
          }
          await t.test("Mika SDK client, PKCE, admin approval, isolation and revocation", async t => {
            const env = { ...process.env };
            const flags = ["MIKA_ENABLED", "MIKA_MCP_INBOUND", "MIKA_SCHEDULES", "MIKA_MULTI_DEVICE", "MIKA_ENDPOINTS"];
            for (const k of flags) process.env[k] = "1";
            t.after(() => {
              for (const k of flags)
                if (env[k] === undefined) delete process.env[k];
                else process.env[k] = env[k];
            });
            const { randomUUID } = require("node:crypto");
            const account = people.mika;
            await approve(account.token);
            const owner = account.user._id;
            const d = await require("../../models/AndroidDevice").create({
              name: "SDK test",
              createdBy: owner,
              tokenHash: secret()
            });
            const device = String(d._id),
              revision = randomUUID();
            const { Connection, Run } = require("../../models/Mika");
            await Connection.create({
              owner,
              device,
              revision,
              confirmed: true,
              verifiedAt: new Date(),
              pin: secret(),
              expected: "0.6.21"
            });
            const options = { name: "Mika test", redirectUri: callback, tool: "mika_task_propose", mikaDevice: device };
            assert.equal((await register(operator, options)).status, 403);
            const reg = await register(account, options);
            assert.equal(reg.status, 201);
            const client = reg.payload.data;
            const grant = await issue(account, client);
            const sdk = await connect(endpoint, grant.access_token);
            const { request } = await httpClient(base, account.token);
            const path = "/api/admin/android-devices/mika/" + device;
            let starts = 0;
            let unavailable = null;
            t.mock.method(require("../../services/mika/transport"), "api", link => ({
              probe: async () => ({ version: "0.1.65", capabilities: ["tasks", "task_recovery"], mcp: false }),
              read: async id => ({ task_id: id, status: "done", answer: "0.6.21" }),
              start: async id => {
                starts++;
                if (String(link.device) === unavailable) throw new Error("offline");
                return { task_id: id, status: "running" };
              },
              action: async id => ({ task_id: id, accepted: true })
            }));
            try {
              const names = (await sdk.listTools()).tools.map(x => x.name);
              assert.deepEqual(names.sort(), ["mika_task_cancel", "mika_task_propose", "mika_task_status"]);
              const eventId = randomUUID();
              const propose = () => sdk.callTool({ name: "mika_task_propose", arguments: { eventId } });
              const first = await propose();
              assert.equal(first.structuredContent?.state, "pending");
              const id = first.structuredContent.id;
              assert.equal((await propose()).structuredContent.id, id);
              assert.equal(starts, 0);
              const overview = await request(path);
              assert.equal(overview.status, 200);
              assert.equal(overview.payload.data.proposals[0].id, id);
              assert.equal(
                (await request(path + "/schedule", "POST", { revision, hour: 8, enabled: true })).status,
                200
              );
              const decision = () => request(path + "/proposals/" + id, "POST", { approve: true });
              assert.equal((await decision()).status, 200);
              assert.equal((await decision()).status, 409);
              assert.equal(starts, 1);
              assert.equal(await Run.countDocuments({ owner, device }), 1);
              const poll = await sdk.callTool({ name: "mika_task_status", arguments: { id } });
              assert.equal(poll.structuredContent.state, "running");
              assert.equal(JSON.stringify(poll).includes(device), false);
              const cancel = await sdk.callTool({ name: "mika_task_cancel", arguments: { id } });
              assert.equal(cancel.structuredContent.stopRequested, true);
              assert.equal((await account.call("/clients/" + client.id + "/revoke", "POST", {})).status, 200);
              assert.equal((await call(grant.access_token, "tools/list")).status, 401);
              const targets = [];
              for (const i of [1, 2]) {
                const phone = await require("../../models/AndroidDevice").create({
                  name: "Lab " + i,
                  createdBy: owner,
                  tokenHash: secret()
                });
                const device = String(phone._id),
                  token = secret();
                const prefix = "/api/admin/android-devices/mika/" + device;
                process.env.MIKA_ENDPOINTS = JSON.stringify({
                  [device]: { ip: "100.64.0." + i, vpn: true, port: 8765 }
                });
                const paired = await request(prefix + "/pair", "POST", { token, previous: null, expected: "0.6.21" });
                assert.equal(paired.status, 200);
                assert.ok(!JSON.stringify(paired.payload).includes(token));
                const revision = paired.payload.data.revision;
                const stored = await Connection.findOne({ device }).select("+secret").lean();
                assert.notEqual(stored.secret, token);
                assert.equal((await request(prefix + "/confirm", "POST", { revision })).status, 200);
                const run = await request(prefix + "/run", "POST", { revision, requestId: randomUUID() });
                assert.equal(run.status, 200);
                const r = run.payload.data;
                const completed = await request(prefix + "/runs/" + r.id + "/read", "POST", { version: r.version });
                assert.equal(completed.payload.data.verified, true);
                targets.push({ device, revision });
              }
              unavailable = targets[0].device;
              const batchPath = "/api/admin/android-devices/mika/" + unavailable + "/batch";
              const requestId = randomUUID();
              const launch = () => request(batchPath, "POST", { targets, requestId });
              const batch = await launch();
              assert.equal(batch.status, 200);
              assert.deepEqual(
                batch.payload.data.items.map(x => x.status),
                ["unknown", "running"]
              );
              assert.equal((await launch()).status, 200);
              assert.equal(starts, 5);
              const stop = await request(batchPath + "/" + requestId + "/cancel", "POST", {});
              assert.equal(stop.status, 200);
              assert.ok(stop.payload.data.items.every(x => x.stop));
              const status = await request(batchPath + "/" + requestId);
              assert.equal(status.payload.data.done, 0);
              assert.equal(status.payload.data.total, 2);
              process.env.MIKA_ENABLED = "0";
              assert.equal((await launch()).status, 403);
            } finally {
              await sdk.close();
            }
          });
          await t.test(
            "Independent OAuth survives device removal and changing duration fences existing credentials",
            async () => {
              assert.equal((await register(owner, { ...fields, durationHours: 0 })).status, 403);
              assert.equal((await register(operator, { ...system, durationHours: -1 })).status, 400);
              const created = await register(operator, { ...system, durationHours: 0 });
              assert.equal(created.status, 201);
              const client = created.payload.data;
              const path = "/clients/" + client.id;
              const pending = await authorize(client);
              const incomplete = { request: pending.request, accept: true, background: true };
              assert.equal((await operator.call("/consent/decide", "POST", incomplete)).status, 400);
              const first = await issue(operator, client);
              const doc = await Registration.findById(client.id).select("+grant").lean();
              assert.equal(doc.grant.independent, true);
              assert.equal(doc.grant.absoluteUntil, null);
              await Registration.updateOne(
                { _id: client.id },
                { $set: { "grant.session": otherId(), "grant.device": otherId() } }
              );
              const refresh = token =>
                post(issuer.token_endpoint, {
                  client_id: client.id,
                  resource: endpoint,
                  grant_type: "refresh_token",
                  refresh_token: token
                });
              assert.equal((await call(first.access_token, "tools/list")).status, 200);
              const result = await refresh(first.refresh_token);
              assert.equal(result.status, 200);
              const next = await result.json();
              assert.equal((await call(first.access_token, "tools/list")).status, 401);
              assert.equal((await call(next.access_token, "tools/list")).status, 200);
              const live = (await operator.call()).payload.data.clients.find(c => c.id === client.id);
              assert.equal(live.independent, true);
              const change = revision => operator.call(path + "/duration", "PUT", { durationHours: 8, revision });
              assert.equal((await change(client.durationRevision)).status, 409);
              const flow = await authorize(client);
              assert.equal((await change(live.durationRevision)).status, 200);
              assert.equal((await decide(operator, flow.request, true)).status, 404);
              assert.equal((await call(next.access_token, "tools/list")).status, 401);
              assert.equal((await refresh(next.refresh_token)).status, 400);
              const login = await issue(operator, { ...client, durationHours: 8 });
              await Registration.updateOne({ _id: client.id }, { $set: { "grant.device": otherId() } });
              assert.equal((await call(login.access_token, "tools/list")).status, 403);
              assert.equal((await operator.call(path, "DELETE")).status, 200);
            }
          );
          await t.test(
            "Read bundles bind every scope, use explicit background consent and isolate rotating sessions",
            async () => {
              const options = {
                name,
                redirectUri: callback,
                tool: "bundle",
                tools: ["system_health", "system_version", "task_status"],
                taskId,
                durationHours: 720,
                perDay: 6,
                perHour: 2,
                allowedIps: ["127.0.0.1"]
              };
              for (const bad of [
                { tools: ["notifyvn_send"] },
                { tools: ["task_status", "task_status"] },
                { tools: [] },
                { durationHours: 16 },
                { allowedIps: ["invalid"] },
                { perHour: 0 },
                { tools: ["system_version"] }
              ]) {
                assert.equal((await register(operator, { ...options, ...bad })).status, 400);
              }
              assert.equal((await register(owner, { ...options, tools: ["task_status"] })).status, 403);
              const created = await register(operator, options);
              assert.equal(created.status, 201);
              const bundle = created.payload.data;
              const path = "/clients/" + bundle.id;
              assert.equal((await authorize(bundle, { scope: "mcp.system.health.read" })).status, 400);
              const pending = await authorize(bundle, { scope: bundle.scope.split(" ").reverse().join(" ") });
              assert.equal(pending.status, 303);
              assert.equal((await decide(operator, pending.request, true)).status, 400);
              assert.equal((await decide(operator, pending.request, false)).status, 200);
              const primary = await issue(operator, bundle);
              const second = await issue(operator, bundle);
              const list = async () => (await operator.call()).payload.data.clients.find(c => c.id === bundle.id);
              const live = await list();
              assert.equal(live.sessions.length, 2);
              assert.ok(live.sessions.every(s => s.background));
              assert.doesNotMatch(
                JSON.stringify(live),
                /familyKey|bindings|accessHash|refreshHash|codeHash|verificationVersion/
              );
              const sdk = await connect(endpoint, primary.access_token);
              try {
                assert.deepEqual((await sdk.listTools()).tools.map(t => t.name).sort(), [...options.tools].sort());
                const result = await sdk.callTool({ name: "task_status", arguments: { taskId } });
                assert.equal(result.structuredContent.taskId, taskId);
              } finally {
                await sdk.close();
              }
              assert.equal(
                (await call(second.access_token, "tools/call", { name: "system_version", arguments: {} })).status,
                200
              );
              assert.equal(
                (await call(primary.access_token, "tools/call", { name: "system_health", arguments: {} })).status,
                429
              );
              assert.equal((await list()).hourlyUsed, 2);
              const refresh = token =>
                post(issuer.token_endpoint, {
                  client_id: bundle.id,
                  resource: endpoint,
                  grant_type: "refresh_token",
                  refresh_token: token
                });
              const response = await refresh(primary.refresh_token);
              assert.equal(response.status, 200);
              const renewed = await response.json();
              assert.equal((await call(primary.access_token, "tools/list")).status, 401);
              assert.equal((await call(renewed.access_token, "tools/list")).status, 200);
              assert.equal((await refresh(primary.refresh_token)).status, 400);
              assert.equal((await call(renewed.access_token, "tools/list")).status, 401);
              assert.equal((await call(second.access_token, "tools/list")).status, 200);
              const sessionPath = path + "/sessions/" + live.sessions[1].id;
              assert.equal((await owner.call(sessionPath, "DELETE")).status, 404);
              assert.equal((await operator.call(sessionPath, "DELETE")).status, 200);
              assert.equal((await call(second.access_token, "tools/list")).status, 401);
              const third = await issue(operator, bundle);
              assert.equal(
                (await post(issuer.revocation_endpoint, { client_id: bundle.id, token: third.refresh_token })).status,
                200
              );
              assert.equal((await call(third.access_token, "tools/list")).status, 401);
              const fourth = await issue(operator, bundle);
              const stored = await Registration.findById(bundle.id).select("+sessions").lean();
              const grant = stored.sessions[0];
              // Expiration of the browser login alone does not end a separately
              // approved background session. A removed device must end it.
              await Registration.updateOne(
                { _id: bundle.id },
                { $set: { "sessions.0.session": new mongoose.Types.ObjectId() } }
              );
              assert.equal((await call(fourth.access_token, "tools/list")).status, 200);
              assert.ok(grant.absoluteUntil.getTime() - grant.issuedAt.getTime() === 720 * 3600000);
              await Registration.updateOne(
                { _id: bundle.id },
                { $set: { "sessions.0.device": new mongoose.Types.ObjectId() } }
              );
              assert.equal((await call(fourth.access_token, "tools/list")).status, 403);
              assert.equal((await refresh(fourth.refresh_token)).status, 400);
              assert.equal((await operator.call(path, "DELETE")).status, 200);
            }
          );
          await t.test("Scoped operational tools use local projections and never expose underlying text", async t => {
            const subject = { role: "admin", _id: operator.user._id };
            const models = require("../../services/mcp/observations").tools;
            const catalog = require("../../services/mcp/catalog");
            t.mock.method(require("../../services/backup"), "list", async () => []);
            t.mock.method(require("../../services/githubRepository"), "current", async () => ({ repositoryId: 33 }));
            t.mock.method(require("../../services/systemUpdates"), "run", async () => null);
            t.mock.method(require("../../services/disasterRecovery"), "status", async () => null);
            const zone = "a".repeat(32);
            await require("../../models/CloudflareManagerZone").create({
              _id: zone,
              name: "PRIVATE_ZONE",
              revision: 1
            });
            const dns = t.mock.method(require("../../services/cloudflareManagerZones"), "records", async id => {
              assert.equal(id, zone);
              return {
                items: [
                  { type: "TXT", name: "PRIVATE_DOMAIN", content: "PRIVATE_TXT", proxied: false },
                  { id: "PRIVATE_ID", modified_on: "1", type: "A", ttl: 60, proxied: false }
                ],
                total: 1
              };
            });
            const read = (tool, args = {}) => catalog.read(subject, { tool, owner: subject._id }, args);
            const agent = require("../../services/mcp/chatgpt/store");
            assert.equal(await read("chatgpt_status"), null);
            const data = agent.initial();
            data.tasks.push({ state: "draft", text: "PRIVATE_DRAFT", expires: Date.now() + 60000 });
            const account = await agent.Account.create({
              _id: subject._id,
              enabled: false,
              secret: require("../../services/secretCrypto").encrypt(JSON.stringify(data))
            });
            t.after(() => account.deleteOne());
            assert.equal((await read("chatgpt_status")).pending, 1);
            const { items } = await read("cloudflare_zones");
            assert.equal(await read("dns_list", { zoneRef: "0".repeat(16) }), null);
            assert.equal(dns.mock.callCount(), 0);
            const now = Date.now();
            const local = "a".repeat(64);
            t.mock.method(require("../../services/dockerInventory"), "snapshot", async () => ({
              status: "online",
              collectedAt: new Date(),
              containers: [{ containerId: local }]
            }));
            t.mock.method(require("../../services/dockerObserve"), "history", async (req, id) => {
              assert.equal(id, local);
              return {
                now: now / 1000,
                stale: false,
                samples: [{ at: now / 1000, avg: [0, 200] }],
                events: [{ action: "oom", service: "PRIVATE_" }],
                eventsLimited: false
              };
            });
            const { createHash } = require("node:crypto");
            const ref = (k, v) =>
              createHash("sha256")
                .update(k + ":" + v)
                .digest("hex")
                .slice(0, 16);
            const reporter = await require("../../models/ClusterCapacityNode").create({
              _id: "PRIVATE_mcp",
              measuredAt: new Date(),
              summary: { slo: { api: { samples: 0 } } }
            });
            t.after(() => reporter.deleteOne());
            const item = await require("../../models/VpsNode").collection.insertOne({
              environment: "test",
              activeRegistration: true,
              state: "active",
              role: "app"
            });
            t.after(() => require("../../models/VpsNode").collection.deleteOne({ _id: item.insertedId }));
            const manager = require("../../services/cloudflareManagerZones");
            t.mock.method(manager, "summary", async () => {
              throw Error("PRIVATE_");
            });
            t.mock.method(manager, "traffic", async () => ({ requests: 10, cachedRequests: 3 }));
            const nginx = require("../../services/nginxManager");
            t.mock.method(nginx, "snapshot", async () => ({ instances: [{ state: "active", config: "PRIVATE_" }] }));
            t.mock.method(nginx, "httpsStatus", async () => ({
              available: true,
              items: [{ domain: "PRIVATE_", expiresAt: Math.floor(now / 1000) + 3 * 86400 }]
            }));
            const zoneArgs = { zoneRef: items[0].ref };
            assert.equal(await read("dns_diagnostics", { zoneRef: "0".repeat(16) }), null);
            assert.equal((await read("domain_health", zoneArgs)).active, null);
            assert.equal((await read("cloudflare_traffic", zoneArgs)).hitPct, 30);
            assert.equal((await read("ssl_certificates")).items[0].days, 2);
            const { recordRef, version } = (await read("dns_diagnostics", zoneArgs)).items[0];
            const draft = { ...zoneArgs, recordRef, version, ttl: 300 };
            assert.equal((await read("dns_change_preview", draft)).before, 60);
            assert.equal((await read("dns_change_preview", { ...draft, version: "0".repeat(16) })).state, "changed");
            assert.equal(await read("dns_change_preview", { ...draft, url: "https://example.invalid" }), null);
            const incident = await require("../../models/Incident").create({
              fingerprint: "PRIVATE_1",
              title: "PRIVATE_"
            });
            t.after(() => incident.deleteOne());
            t.mock.method(require("../../services/storage"), "stats", async () => ({ files: 1, bytes: 500 }));
            t.mock.method(require("../../services/moduleRegistry"), "snapshot", async () => ({
              items: [{ id: "PRIVATE_", dependencies: [], version: "PRIVATE_" }],
              summary: { degraded: 0 }
            }));
            t.mock.method(require("../../services/credentials"), "list", async () => ({ items: [], total: 0 }));
            const attempt = { runId: 77, attempt: 2 };
            const fixtures = {
              incident_timeline: { incidentId: String(incident._id) },
              github_pr_details: { number: 1 },
              github_ci_diagnostics: attempt,
              release_assessment: attempt,
              deployment_timeline: attempt,
              rollback_preview: attempt,
              release_compare: { from: attempt, to: attempt },
              recovery_preview: { store: "local" },
              domain_health: zoneArgs,
              cloudflare_traffic: zoneArgs,
              dns_diagnostics: zoneArgs,
              dns_change_preview: draft,
              vps_maintenance_preview: { nodeRef: ref("node", item.insertedId) },
              vps_capacity_forecast: { reporterRef: ref("capacity", reporter._id) },
              docker_diagnostics: { containerRef: ref("local-container", local) }
            };
            assert.equal(
              (await read("vps_maintenance_preview", fixtures.vps_maintenance_preview)).wouldDrainLast,
              true
            );
            assert.equal((await read("docker_diagnostics", fixtures.docker_diagnostics)).oom, 1);
            assert.equal(await read("docker_diagnostics", { containerRef: ref("docker", local.slice(0, 12)) }), null);
            for (const name of Object.keys(models)) {
              const result = await read(
                name,
                fixtures[name] ??
                  (name === "deployment_verify"
                    ? { runId: 77, attempt: 2 }
                    : name === "dns_list"
                      ? { zoneRef: items[0].ref }
                      : name === "knowledge_fetch"
                        ? { id: "ops:connect" }
                        : {})
              );
              assert.ok(result, name);
              assert.doesNotMatch(
                JSON.stringify(result),
                /PRIVATE_|sensitive@|errors?Message|displayName|accessHash|bearer|sourceId|mcpc_/i
              );
            }
            assert.equal(dns.mock.callCount(), 6);
            const scoped = await register(owner, {
              name,
              redirectUri: callback,
              tool: "bundle",
              tools: ["task_list", "task_failures", "task_summary"]
            });
            assert.equal(scoped.status, 201);
            const token = await issue(owner, scoped.payload.data);
            const sdk = await connect(endpoint, token.access_token);
            try {
              const appUri = "ui://quangit/task_summary.html";
              const tool = (await sdk.listTools()).tools.find(x => x.name === "task_summary");
              assert.equal(tool._meta.ui.resourceUri, appUri);
              assert.deepEqual(
                (await sdk.listResources()).resources.map(x => x.uri),
                [appUri]
              );
              const view = (await sdk.readResource({ uri: appUri })).contents[0];
              assert.equal(view.mimeType, "text/html;profile=mcp-app");
              assert.match(view.text, /ui\/initialize/);
              assert.doesNotMatch(view.text, /PRIVATE_|auth_token|mcpc_/);
              await assert.rejects(sdk.readResource({ uri: "ui://quangit/food_order_summary.html" }));
              await assert.rejects(sdk.readResource({ uri: "ismd5://guides/connect" }));
              const tasks = await sdk.callTool({ name: "task_list", arguments: { limit: 3 } });
              assert.equal(tasks.structuredContent.items[0].taskId, taskId);
              assert.equal((await sdk.callTool({ name: "task_summary", arguments: {} })).structuredContent.active, 1);
              assert.equal(
                (await sdk.callTool({ name: "task_failures", arguments: {} })).structuredContent.items.length,
                0
              );
              assert.doesNotMatch(JSON.stringify(tasks), /PRIVATE_|sensitive@|sourceId|actor|email/);
              const now = Date.now();
              await Task.collection.updateOne({ _id: task._id }, { $set: { updatedAt: new Date(now - 180000) } });
              const inactive = await sdk.callTool({ name: "task_summary", arguments: {} });
              assert.equal(inactive.structuredContent.stale, 1);
              await Task.collection.updateOne(
                { _id: task._id },
                {
                  $set: {
                    createdAt: new Date(now - 2 * 86400000),
                    status: "failed",
                    isTerminal: true,
                    finishedAt: new Date(now - 1000)
                  }
                }
              );
              const failures = await sdk.callTool({ name: "task_summary", arguments: {} });
              assert.equal(failures.structuredContent.failed24h, 1);
              assert.equal(failures.structuredContent.stale, 0);
              await Task.collection.updateOne(
                { _id: task._id },
                {
                  $set: {
                    createdAt: task.createdAt,
                    status: "running",
                    isTerminal: false,
                    finishedAt: null,
                    updatedAt: new Date()
                  }
                }
              );
            } finally {
              await sdk.close();
            }
            assert.equal((await owner.call("/clients/" + scoped.payload.data.id, "DELETE")).status, 200);
            assert.equal((await owner.call("/dashboard")).status, 403);
            const report = (await operator.call("/dashboard")).payload.data;
            assert.equal(report.hours.length, 24);
            assert.doesNotMatch(JSON.stringify(report), /PRIVATE_|mcpc_|_id|actor|sourceId/);
          });
          await t.test(
            "Resources, prompts and knowledge need separate scopes and work through the real SDK",
            async () => {
              assert.equal((await call(first.access_token, "resources/list")).status, 200);
              assert.equal((await (await call(first.access_token, "prompts/list")).json()).error.code, -32601);
              const registered = await register(operator, {
                name,
                redirectUri: callback,
                tool: "bundle",
                tools: ["knowledge_fetch", "knowledge_search", "prompt_catalog"]
              });
              assert.equal(registered.status, 201);
              const library = registered.payload.data;
              const auth = await issue(operator, library);
              const sdk = await connect(endpoint, auth.access_token);
              try {
                const { resources } = await sdk.listResources();
                assert.equal(resources.length, 6);
                const { contents } = await sdk.readResource({ uri: "ismd5://guides/connect" });
                assert.match(contents[0].text, /PKCE S256/);
                const { prompts } = await sdk.listPrompts();
                assert.equal(prompts.length, 6);
                const report = await sdk.getPrompt({ name: "backup_review" });
                assert.match(report.messages[0].content.text, /sao lưu/);
                const search = await sdk.callTool({ name: "knowledge_search", arguments: { q: "PKCE" } });
                assert.ok(search.structuredContent.items.some(row => row.id === "ops:connect"));
                const fetched = await sdk.callTool({ name: "knowledge_fetch", arguments: { id: "ops:connect" } });
                assert.equal(fetched.structuredContent.text, contents[0].text);
                await assert.rejects(sdk.readResource({ uri: "ismd5://guides/unknown" }));
              } finally {
                await sdk.close();
              }
              const legacy = await call(auth.access_token, "prompts/list");
              assert.equal((await legacy.json()).result.prompts.length, 6);
              assert.equal((await operator.call("/clients/" + library.id, "DELETE")).status, 200);
            }
          );
          await t.test("Outbound SDK only reads known providers for the owner and strips private data", async t => {
            const { Remote } = require("../../models/Mcp");
            const gitToken = "github_pat_" + secret().replaceAll("-", "A");
            const { sessionId } = await services.auth.verifySession(operator.token);
            await Session.updateOne({ _id: sessionId }, { $set: { reauthenticatedAt: new Date() } });
            const repo = { owner: "example", name: "test", repository: "example/test", repositoryId: 11 };
            t.mock.method(require("../../services/githubRepository"), "current", async () => repo);
            let invalid = false;
            const calls = [];
            t.mock.method(require("../../services/adminAssistantTransport"), "request", async (url, options) => {
              const rpc = JSON.parse(options.body);
              calls.push({ url, method: rpc.method, headers: options.headers, args: rpc.params?.arguments });
              const git = url === "https://api.githubcopilot.com/mcp/readonly";
              if (invalid) throw Error("SECRET_PROVIDER_ERROR");
              if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
              let result;
              if (rpc.method === "initialize")
                result = {
                  protocolVersion: rpc.params.protocolVersion,
                  capabilities: { tools: {} },
                  serverInfo: { name: "fake", version: "1" }
                };
              else if (rpc.method === "tools/list")
                result = {
                  tools: [git ? "list_pull_requests" : "search_openai_docs", "write_secret"].map(name => ({
                    name,
                    description: "UNTRUSTED",
                    inputSchema: { type: "object" }
                  }))
                };
              else if (rpc.method === "tools/call")
                result = {
                  content: [
                    {
                      type: "text",
                      text: JSON.stringify(
                        git
                          ? [{ number: 99, state: "open", draft: true, body: "SECRET" }]
                          : {
                              hits: [
                                { url: "https://developers.openai.com/a?token=SECRET#fragment", content: "SECRET" },
                                { url: "https://other.invalid/" }
                              ]
                            }
                      )
                    }
                  ]
                };
              return Response.json({ jsonrpc: "2.0", id: rpc.id, result });
            });
            const base = "/remotes/";
            assert.equal((await reader.call("/remotes")).status, 403);
            assert.equal((await owner.call(base + "docs", "POST", {})).status, 403);
            assert.equal((await operator.call(base + "custom", "POST", {})).status, 400);
            assert.equal((await operator.call(base + "docs", "POST", { url: "https://other.invalid" })).status, 400);
            for (const provider of ["docs", "github"]) {
              const git = provider === "github",
                path = base + provider,
                topic = git ? "open" : "mcp";
              const add = await operator.call(path, "POST", git ? { token: gitToken } : {});
              assert.equal(add.status, 201);
              const profiles = (await operator.call("/remotes")).payload.data.items;
              assert.doesNotMatch(JSON.stringify(profiles), /github_pat_|encrypted|SECRET/);
              const { revision } = profiles.find(e => e.provider === provider);
              assert.equal((await owner.call("/remotes")).payload.data.items.length, 0);
              assert.equal((await owner.call(path + "/" + revision, "DELETE")).status, 409);
              assert.equal(
                (await operator.call(path + "/read", "POST", { revision, topic: "write_secret" })).status,
                400
              );
              const res = await operator.call(path + "/read", "POST", { revision, topic });
              assert.equal(res.status, 200);
              assert.deepEqual(
                res.payload.data.items,
                git ? [{ number: 99, state: "open", draft: true }] : [{ url: "https://developers.openai.com/a" }]
              );
              const last = calls.at(-1);
              assert.equal(last.method, "tools/call");
              assert.equal(last.headers.Authorization, git ? "Bearer " + gitToken : undefined);
              assert.deepEqual(
                last.args,
                git
                  ? { owner: "example", repo: "test", state: "open", perPage: 5 }
                  : { query: "Model Context Protocol", limit: 5 }
              );
              if (git) {
                const row = await Remote.findOne({ provider }).select("+encrypted").lean();
                assert.ok(require("../../services/secretCrypto").isEncrypted(row.encrypted));
                assert.ok(!JSON.stringify(row).includes(gitToken));
                repo.repositoryId++;
                assert.equal((await operator.call(path + "/read", "POST", { revision })).status, 409);
              } else {
                assert.equal((await operator.call(path + "/read", "POST", { revision })).payload.data.available, true);
                invalid = true;
                const error = await operator.call(path + "/read", "POST", { revision });
                assert.equal(error.status, 502);
                assert.doesNotMatch(JSON.stringify(error.payload), /SECRET/);
                invalid = false;
              }
              assert.equal((await operator.call(path + "/" + revision, "DELETE")).status, 200);
              assert.equal((await operator.call(path + "/read", "POST", { revision, topic })).status, 409);
            }
            assert.equal(calls.filter(item => item.method === "tools/call").length, 2);
            assert.ok(calls.every(item => !item.headers.Cookie && !item.headers.cookie));
            assert.equal(await Remote.countDocuments(), 0);
            assert.doesNotMatch(
              JSON.stringify(await Audit.find({ action: /^mcp\.remote/ }).lean()),
              /github_pat_|SECRET/
            );
          });
          await t.test("MCP addon reports bind the exact declaration, trust and installation", async () => {
            const Addon = require("../../models/Addon"),
              Trust = require("../../models/AddonTrust");
            const id = "report-demo",
              version = "1.1.0",
              digest = "d".repeat(64),
              contentDigest = "e".repeat(64);
            const mcp = require("../../services/addons/mcp").defineTools([
              { name: "runtime", projection: "health" },
              { name: "version", projection: "release" }
            ]);
            await Addon.create({
              _id: id,
              digest,
              enabled: true,
              manifest: { id, version, dataVersion: 42, mcp },
              trust: { contentDigest, approvedAt: new Date() },
              settings: { secret: "HIDDEN" }
            });
            assert.deepEqual((await operator.call()).payload.data.extensions, []);
            await Trust.create({ _id: contentDigest, addon: id, version, archiveDigest: digest });
            const list = (await operator.call()).payload.data.extensions;
            assert.equal(list.length, 2);
            assert.deepEqual((await owner.call()).payload.data.extensions, []);
            const extension = { id, name: "runtime", revision: list[0].revision };
            const preview = () => operator.call("/extensions/preview", "POST", extension);
            const inspected = await preview();
            assert.equal(inspected.status, 200);
            assert.equal(inspected.payload.data.report.projection, "health");
            assert.doesNotMatch(JSON.stringify(inspected.payload), /HIDDEN|digest|settings/);
            assert.equal((await owner.call("/extensions/preview", "POST", extension)).status, 403);
            const data = { name, redirectUri: callback, tool: "addon_report", extension };
            assert.equal((await register(owner, data)).status, 403);
            assert.equal(
              (await register(operator, { ...data, extension: { ...extension, name: "version" } })).status,
              409
            );
            assert.equal(
              (await register(operator, { ...system, tool: "bundle", tools: ["addon_report"] })).status,
              400
            );
            const added = await register(operator, data);
            assert.equal(added.status, 201);
            const app = added.payload.data,
              grant = await issue(operator, app);
            const sdk = await connect(endpoint, grant.access_token);
            try {
              assert.deepEqual(
                (await sdk.listTools()).tools.map(t => t.name),
                ["addon_report"]
              );
              const result = await sdk.callTool({ name: "addon_report", arguments: {} });
              assert.deepEqual(result.structuredContent.report, {
                id,
                name: "runtime",
                version,
                projection: "health",
                failures: 0,
                lastSuccess: null
              });
              assert.doesNotMatch(JSON.stringify(result), /HIDDEN|digest|settings/);
            } finally {
              await sdk.close();
            }
            await Addon.updateOne({ _id: id }, { $set: { "health.quarantinedAt": new Date() } });
            assert.deepEqual((await operator.call()).payload.data.extensions, []);
            assert.equal((await preview()).status, 409);
            await Addon.updateOne({ _id: id }, { $set: { "health.quarantinedAt": null, digest: "b".repeat(64) } });
            assert.equal((await preview()).status, 409);
            assert.equal((await operator.call("/clients/" + app.id + "/diagnostics")).payload.data.ready, false);
            assert.equal((await register(operator, data)).status, 409);
            await Addon.updateOne({ _id: id }, { $set: { digest } });
            await Trust.updateOne({ _id: contentDigest }, { $set: { revokedAt: new Date() } });
            // Valid token loses source authorization. The first denial tears down the grant.
            assert.equal((await call(grant.access_token, "tools/list")).status, 403);
            assert.equal((await call(grant.access_token, "tools/list")).status, 401);
            assert.equal((await operator.call("/clients/" + app.id, "DELETE")).status, 200);
          });
          await t.test("Only fresh owner approval can retry one unchanged failed backup verification", async t => {
            const reviewer = people.reviewer;
            await approve(reviewer.token);
            const { sessionId } = await services.auth.verifySession(reviewer.token);
            await Session.updateOne({ _id: sessionId }, { $set: { reauthenticatedAt: new Date() } });
            const backupId = "2026-12-01T10-30-00-000Z";
            const verify = t.mock.method(require("../../services/backupVerification"), "verify", async target => {
              assert.equal(target, backupId);
            });
            const notify = t.mock.method(require("../../services/notifyVn"), "send", async id =>
              assert.equal(String(id), String(reviewer.user._id))
            );
            const doc = await Task.create({
              actor: reviewer.user._id,
              kind: "backup_verify",
              sourceNamespace: "system-task",
              sourceId: otherId(),
              category: "backup",
              status: "failed",
              title: "PRIVATE_VERIFY",
              isTerminal: true,
              metadata: { backupId },
              finishedAt: new Date()
            });
            const payload = {
              name,
              redirectUri: callback,
              tool: "task_retry_request",
              taskId: String(doc._id),
              alertRequests: true
            };
            assert.equal((await register(operator, payload)).status, 403);
            assert.equal((await register(reviewer, { ...payload, taskId })).status, 404);
            const registration = await register(reviewer, payload);
            assert.equal(registration.status, 201);
            const app = registration.payload.data;
            const issued = await issue(reviewer, app);
            const propose = async eventId =>
              (await (await call(issued.access_token, "tools/call", { name: app.tool, arguments: { eventId } })).json())
                .result;
            const first = await propose("evt1");
            assert.equal(first.structuredContent?.state, "pending");
            assert.deepEqual((await propose("evt1")).structuredContent, first.structuredContent);
            assert.equal((await propose("evt2")).isError, true);
            assert.equal(notify.mock.callCount(), 1);
            assert.equal(verify.mock.callCount(), 0);
            const path = "/approvals/" + first.structuredContent.id;
            assert.equal((await owner.call(path, "POST", { accept: true })).status, 403);
            assert.equal((await operator.call(path, "POST", { accept: false })).status, 403);
            const list = await reviewer.call("/approvals");
            assert.equal(list.payload.data.items.length, 1);
            assert.doesNotMatch(JSON.stringify(list.payload), /PRIVATE_|snapshot|generation|backupId/);
            const answers = await Promise.all([1, 2].map(() => reviewer.call(path, "POST", { accept: true })));
            assert.deepEqual(answers.map(a => a.status).sort(), [200, 409]);
            assert.equal(verify.mock.callCount(), 1);
            assert.ok((await Task.findById(doc._id).lean()).nativeRetryAdmittedAt);
            assert.equal((await reviewer.call(path, "POST", { accept: true })).status, 409);
            assert.equal((await reviewer.call("/clients/" + app.id, "DELETE")).status, 200);
            const other = await Task.create({ ...doc.toObject(), _id: otherId(), sourceId: otherId() });
            const registerAgain = async () => {
              const result = await register(reviewer, { ...payload, taskId: String(other._id), alertRequests: false });
              const handle = await issue(reviewer, result.payload.data);
              const proposed = await (
                await call(handle.access_token, "tools/call", { name: app.tool, arguments: { eventId: "retry-claim" } })
              ).json();
              return proposed.result.structuredContent.id;
            };
            const changed = await registerAgain();
            await Task.updateOne({ _id: other._id }, { $inc: { version: 1 } });
            assert.equal((await reviewer.call("/approvals/" + changed, "POST", { accept: true })).status, 409);
            const expired = await registerAgain();
            await require("../../models/Mcp").Approval.updateOne(
              { _id: expired },
              { $set: { expiresAt: new Date(0) } }
            );
            assert.equal((await reviewer.call("/approvals/" + expired, "POST", { accept: true })).status, 409);
            const reject = await registerAgain();
            assert.equal((await reviewer.call("/approvals/" + reject, "POST", { accept: false })).status, 200);
            assert.equal((await reviewer.call("/approvals/" + reject, "POST", { accept: true })).status, 409);
            assert.equal(verify.mock.callCount(), 1);
            assert.equal(notify.mock.callCount(), 1);
          });
          return;
        }
        await t.test("Watchlist has a fixed set, rejects partial visibility and never grants extra tools", async () => {
          const extraId = otherId();
          const companion = await Task.create({
            ...task.toObject(),
            _id: otherId(),
            sourceId: extraId,
            resourceId: extraId,
            status: "success",
            isTerminal: true,
            progress: 100
          });
          const ids = [taskId, String(companion._id)];
          const template = { name, redirectUri: callback, tool: "task_watchlist", taskIds: ids, perMinute: 4 };
          for (const taskIds of [
            [taskId],
            [taskId, taskId],
            ids.concat(Array.from({ length: 4 }, otherId)),
            [taskId, "x"]
          ])
            assert.equal((await register(owner, { ...template, taskIds })).status, 400);
          for (const perMinute of [0, 31, 1.5, "3"])
            assert.equal((await register(owner, { ...template, perMinute })).status, 400);
          assert.equal((await register(owner, { ...template, taskIds: [taskId, otherId()] })).status, 404);
          assert.equal((await register(owner, { ...fields, taskIds: ids })).status, 400);
          const created = await register(owner, template);
          assert.equal(created.status, 201);
          const watch = created.payload.data;
          assert.deepEqual(watch.taskIds, ids);
          assert.equal(watch.scope, "mcp.tasks.watchlist.read");
          const path = "/clients/" + watch.id;
          assert.equal((await operator.call(path + "/preview", "POST", {})).status, 404);
          assert.equal((await owner.call(path + "/activity")).status, 403);
          assert.equal((await operator.call(path + "/activity")).status, 404);
          assert.equal((await owner.call(path + "/preview", "POST", { taskId: otherId() })).status, 400);
          const preview = await owner.call(path + "/preview", "POST", {});
          assert.equal(preview.status, 200);
          assert.deepEqual(
            preview.payload.data.result.tasks.map(item => item.taskId),
            ids
          );
          assert.equal(preview.payload.data.result.finished, 1);
          assert.doesNotMatch(JSON.stringify(preview.payload), /PRIVATE_|sensitive@|accessHash|generation|binding/);
          assert.equal((await owner.call(path + "/preview", "POST", {})).status, 429);
          const saved = await Registration.findById(watch.id).select("+grant").lean();
          assert.equal(saved.grant, undefined);
          assert.equal(saved.calls, 0);
          const auth = await issue(owner, watch);
          const client = await connect(endpoint, auth.access_token);
          try {
            const listing = await client.listTools();
            assert.deepEqual(
              listing.tools.map(tool => tool.name),
              ["task_watchlist"]
            );
            const output = await client.callTool({ name: watch.tool, arguments: {} });
            assert.deepEqual(
              output.structuredContent.tasks.map(item => item.taskId),
              ids
            );
            assert.equal(output.structuredContent.tasks[0].progress, 60);
            assert.equal(output.structuredContent.finished, 1);
            assert.doesNotMatch(JSON.stringify(output), /PRIVATE_|sensitive@|sourceId|actor/);
          } finally {
            await client.close();
          }
          for (const args of [
            { name: "task_status", arguments: { taskId } },
            { name: watch.tool, arguments: { taskIds: ids } }
          ]) {
            const response = await call(auth.access_token, "tools/call", args);
            assert.doesNotMatch(await response.text(), /structuredContent|PRIVATE_|sensitive@/);
          }
          await Task.updateOne({ _id: companion._id }, { $set: { sourceId: otherId() } });
          const denied = await call(auth.access_token, "tools/call", { name: watch.tool, arguments: {} });
          assert.equal(denied.status, 403);
          assert.doesNotMatch(await denied.text(), /taskId|progress|PRIVATE_/);
          await Task.updateOne({ _id: companion._id }, { $set: { sourceId: extraId } });
          assert.equal((await call(auth.access_token, "tools/list")).status, 401);
          assert.equal((await owner.call(path, "DELETE")).status, 200);
        });

        await t.test("Version scope, custom quota, redacted audit and pause have independent enforcement", async () => {
          const cfg = { ...system, tool: "system_version", perMinute: 2 };
          assert.equal((await register(owner, cfg)).status, 403);
          const registered = await register(operator, cfg);
          assert.equal(registered.status, 201);
          const appVersion = registered.payload.data;
          const path = "/clients/" + appVersion.id;
          const current = async () =>
            (await operator.call()).payload.data.clients.find(client => client.id === appVersion.id);
          const pause = () => operator.call(path + "/pause", "POST", {});
          const resume = pauseId => operator.call(path + "/resume", "POST", { pauseId });
          assert.equal((await owner.call(path + "/pause", "POST", {})).status, 404);
          assert.equal((await operator.call(path + "/activity")).payload.data.items.length, 0);
          const auth = await issue(operator, appVersion);
          const probe = () => call(auth.access_token, "tools/call", { name: "system_version", arguments: {} });
          const result = await Promise.all([probe(), probe(), probe()]);
          assert.deepEqual(result.map(r => r.status).sort(), [200, 200, 429]);
          const version = (await result.find(r => r.ok).json()).result.structuredContent;
          assert.deepEqual(Object.keys(version).sort(), ["coreVersion", "environment", "releaseSha", "sourceModified"]);
          assert.equal(version.coreVersion, require("../../package.json").version);
          const usage = await current();
          assert.equal(usage.perMinute, 2);
          assert.equal(usage.used, 2);
          assert.equal(usage.calls, 2);
          const activity = await operator.call(path + "/activity");
          assert.equal(activity.status, 200);
          assert.equal(activity.payload.data.denied, 1);
          assert.equal(activity.payload.data.allowed, 2);
          assert.ok(activity.payload.data.items.some(item => item.reason === "quota"));
          assert.doesNotMatch(
            JSON.stringify(activity.payload),
            /PRIVATE_|requestId|generation|sourceDigest|mcpc_|toolArgs|userAgent|actorSnapshot/
          );
          const waiting = await authorize(appVersion);
          const pending = await authorize(appVersion);
          const approved = await decide(operator, pending.request, true);
          assert.equal(approved.status, 200);
          const code = new URL(approved.payload.data.redirect).searchParams.get("code");
          assert.equal((await pause()).status, 200);
          assert.equal((await probe()).status, 401);
          assert.equal((await call(first.access_token, "tools/list")).status, 200);
          assert.equal((await authorize(appVersion)).status, 400);
          assert.equal((await operator.call(path + "/preview", "POST", {})).status, 403);
          assert.equal((await decide(operator, waiting.request, true)).status, 404);
          const stopped = await current();
          assert.equal(stopped.paused, true);
          assert.equal(stopped.authorizedUntil, null);
          assert.equal((await resume("f".repeat(64))).status, 409);
          assert.equal((await resume(stopped.pauseId)).status, 200);
          assert.equal(
            (await post(issuer.token_endpoint, { ...auth.exchange, code, code_verifier: pending.verifier })).status,
            400
          );
          assert.equal(
            (
              await post(issuer.token_endpoint, {
                grant_type: "refresh_token",
                client_id: appVersion.id,
                refresh_token: auth.refresh_token,
                resource: endpoint
              })
            ).status,
            400
          );
          assert.equal((await probe()).status, 401);
          assert.equal((await pause()).status, 200);
          assert.equal((await resume(stopped.pauseId)).status, 409);
          assert.equal((await resume((await current()).pauseId)).status, 200);
          const restored = await issue(operator, appVersion);
          assert.equal((await call(restored.access_token, "tools/list")).status, 200);
          assert.equal(
            (await call(restored.access_token, "tools/call", { name: appVersion.tool, arguments: {} })).status,
            429
          );
          assert.equal((await operator.call(path, "DELETE")).status, 200);
        });
        await t.test(
          "Preview is owner-only, verifies the source again after audit and fails closed on write errors",
          async () => {
            const path = "/clients/" + app.id + "/preview";
            const preview = () => owner.call(path, "POST", {});
            assert.equal((await reader.call(path, "POST", {})).status, 403);
            assert.equal((await operator.call(path, "POST", {})).status, 404);
            const session = await services.auth.verifySession(owner.token);
            await Session.updateOne({ _id: session.sessionId }, { $unset: { adminActionAt: 1 } });
            assert.equal((await preview()).status, 403);
            await approve(owner.token);
            const save = audit.record;
            try {
              audit.record = async (req, event, options) => {
                if (event.action === "mcp.preview" && event.metadata.decision === "allow")
                  await Task.updateOne({ _id: task._id }, { $set: { sourceId: otherId() } });
                return save(req, event, options);
              };
              const denied = await preview();
              assert.equal(denied.status, 403);
              assert.doesNotMatch(JSON.stringify(denied.payload), /progress|PRIVATE_|sensitive@/);
            } finally {
              audit.record = save;
              await Task.updateOne({ _id: task._id }, { $set: { sourceId: id } });
            }
            await Registration.updateOne({ _id: app.id }, { $unset: { lastPreviewAt: 1 } });
            try {
              audit.record = async () => {
                throw new Error("PRIVATE_PREVIEW_WRITE");
              };
              const denied = await preview();
              assert.ok(denied.status >= 500);
              assert.doesNotMatch(JSON.stringify(denied.payload), /progress|PRIVATE_|sensitive@/);
            } finally {
              audit.record = save;
            }
            const check = await Registration.findById(app.id).lean();
            assert.equal(check.calls, 0);
            assert.equal((await call(first.access_token, "tools/list")).status, 200);
          }
        );
        const sdk = await connect(endpoint, first.access_token);
        try {
          const { tools } = await sdk.listTools();
          assert.deepEqual(
            tools.map(t => t.name),
            ["task_status"]
          );
          assert.equal(tools[0].annotations.readOnlyHint, true);
          const output = await sdk.callTool({ name: app.tool, arguments: { taskId } });
          assert.deepEqual(Object.keys(output.structuredContent).sort(), [
            "isTerminal",
            "progress",
            "stale",
            "status",
            "taskId",
            "updatedAt"
          ]);
          assert.equal(output.structuredContent.progress, 60);
          assert.doesNotMatch(JSON.stringify(output), /PRIVATE_|sensitive@/);
        } finally {
          await sdk.close();
        }
        const legacyInit = await call(first.access_token, "initialize", {
          clientInfo: { name: "fixture", version: "1" },
          capabilities: {},
          protocolVersion: "2025-11-25"
        });
        assert.equal((await legacyInit.json()).result.protocolVersion, "2025-11-25");
        const legacy = await call(first.access_token, "tools/list");
        assert.equal(legacy.status, 200);
        assert.deepEqual(
          (await legacy.json()).result.tools.map(t => t.name),
          ["task_status"]
        );
        for (const params of [
          { name: "task_cancel", arguments: { taskId } },
          { name: app.tool, arguments: { taskId: otherId() } },
          { name: app.tool, arguments: { taskId, extra: "PRIVATE_DATA" } }
        ]) {
          const data = await (await call(first.access_token, "tools/call", params)).json();
          assert.ok(data.error || data.result?.isError);
          assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|structuredContent/);
        }
        assert.equal((await post(issuer.token_endpoint, first.exchange)).status, 400);
        assert.equal((await call(first.access_token, "tools/list")).status, 401);
        const second = await issue();
        const refresh = {
          grant_type: "refresh_token",
          refresh_token: second.refresh_token,
          client_id: app.id,
          resource: endpoint
        };
        const renewed = await post(issuer.token_endpoint, refresh);
        assert.equal(renewed.status, 200);
        const current = await renewed.json();
        assert.equal((await call(second.access_token, "tools/list")).status, 401);
        assert.equal((await call(current.access_token, "tools/list")).status, 200);
        assert.equal((await post(issuer.token_endpoint, refresh)).status, 400);
        assert.equal((await call(current.access_token, "tools/list")).status, 401);
        const racing = await issue();
        const races = await Promise.all(
          [1, 2].map(() => post(issuer.token_endpoint, { ...refresh, refresh_token: racing.refresh_token }))
        );
        assert.deepEqual(races.map(r => r.status).sort(), [200, 400]);
        const winner = await races.find(r => r.ok).json();
        assert.equal((await call(winner.access_token, "tools/list")).status, 401);
        const third = await issue();
        await User.updateOne({ _id: owner.user._id }, { $set: { "permissions.admin": ["mcp.write", "tasks.read"] } });
        assert.equal((await call(third.access_token, "tools/list")).status, 403);
        await User.updateOne({ _id: owner.user._id }, { $set: { "permissions.admin": roles.owner } });
        assert.equal((await call(third.access_token, "tools/list")).status, 401);
        const replaced = await issue();
        await Task.updateOne({ _id: task._id }, { $set: { sourceId: otherId() } });
        assert.equal((await call(replaced.access_token, "tools/list")).status, 403);
        await Task.updateOne({ _id: task._id }, { $set: { sourceId: id } });
        const fourth = await issue();
        const ownerSession = await services.auth.verifySession(owner.token);
        await Session.updateOne({ _id: ownerSession.sessionId }, { $set: { revokedAt: new Date() } });
        assert.equal((await call(fourth.access_token, "tools/list")).status, 403);
        const notify = { name, redirectUri: callback, tool: "notifyvn_send" };
        const sender = (await register(operator, notify)).payload.data;
        assert.equal(sender.scope, "mcp.notifyvn.send");
        assert.equal((await operator.call("/clients/" + sender.id + "/preview", "POST", {})).status, 403);
        const grant = await issue(operator, sender);
        const receiver = await services.auth.createApiKey(operator.user._id, "Phone", { scopes: ["notifyvn.read"] });
        const writer = await services.auth.createApiKey(operator.user._id, "Sender", { scopes: ["notifyvn.send"] });
        const address = base + "/api/core/v1/notifyvn";
        const payload = { eventId: "report-1", title: "Report", message: "PRIVATE_NOTIFY_TEXT" };
        const sendApi = (key, body) =>
          fetch(address, {
            method: "POST",
            headers: { "X-API-Key": key, "Content-Type": "application/json" },
            body: JSON.stringify(body)
          });
        assert.equal((await sendApi(receiver.key, payload)).status, 403);
        assert.equal((await sendApi(writer.key, { ...payload, userId: otherId() })).status, 400);
        const stream = await fetch(address + "/events", {
          headers: { "X-API-Key": receiver.key },
          signal: AbortSignal.timeout(10000)
        });
        assert.equal(stream.status, 200);
        const frames = stream.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        async function frame() {
          while (!buffer.includes("\n\n")) {
            const { value, done } = await frames.read();
            assert.equal(done, false);
            buffer += value;
          }
          const end = buffer.indexOf("\n\n");
          const data = JSON.parse(buffer.slice(6, end));
          buffer = buffer.slice(end + 2);
          return data.items;
        }
        try {
          await frame();
          const saved = await sendApi(writer.key, payload);
          assert.equal(saved.status, 200);
          const receipt = (await saved.json()).data;
          assert.deepEqual(Object.keys(receipt), ["id"]);
          const received = (await frame()).find(row => row.id === receipt.id);
          assert.equal(received.message, payload.message);
          assert.equal(received.title, "API · Report");
          assert.deepEqual(Object.keys(received).sort(), ["at", "id", "message", "title"]);
          assert.deepEqual((await (await sendApi(writer.key, payload)).json()).data, receipt);
          assert.equal((await sendApi(writer.key, { ...payload, message: "conflict" })).status, 409);
          const sendTool = args => call(grant.access_token, "tools/call", { name: notify.tool, arguments: args });
          const result = (await (await sendTool(payload)).json()).result.structuredContent;
          assert.deepEqual(Object.keys(result), ["id"]);
          assert.notEqual(result.id, receipt.id);
          assert.equal((await frame()).find(row => row.id === result.id).title, "MCP · Report");
          assert.deepEqual((await (await sendTool(payload)).json()).result.structuredContent, result);
          const model = require("../../models/Notification");
          assert.equal(await model.countDocuments({ user: operator.user._id, type: "notifyvn" }), 2);
          assert.equal(await model.countDocuments({ user: owner.user._id, type: "notifyvn" }), 0);
          await services.auth.revokeApiKey(operator.user._id, receiver.id);
          assert.equal((await sendApi(writer.key, { ...payload, eventId: "after-revoke" })).status, 200);
          assert.equal((await frames.read()).done, true);
        } finally {
          await frames.cancel();
        }
        const fb = require("../../services/firebaseMessaging");
        const { Config, Log } = require("../../models/NotifyVnFcm");
        const { request: manage } = await httpClient(base, operator.token);
        const root = "/api/admin/core/fcm";
        assert.equal((await (await httpClient(base, none.token)).request(root)).status, 403);
        const { privateKey } = require("node:crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
        const account = {
          type: "service_account",
          project_id: "notify-demo",
          client_email: "sender@notify-demo.iam.gserviceaccount.com",
          private_key: privateKey.export({ type: "pkcs8", format: "pem" })
        };
        const android = {
          project_info: { project_id: "notify-demo", project_number: "123456789" },
          client: [
            {
              client_info: {
                android_client_info: { package_name: "com.ismd5.notifyvn" },
                mobilesdk_app_id: "1:123456789:android:ab12"
              },
              api_key: [{ current_key: "AIza" + "x".repeat(35) }]
            }
          ]
        };
        const fcmDevice = await services.auth.createApiKey(operator.user._id, "Firebase phone", {
          scopes: ["notifyvn.read"]
        });
        const devToken = secret();
        const binding = require("node:crypto").randomUUID();
        const native = (method = "GET", path = "fcm", key = fcmDevice.key, pair = binding) =>
          fetch(address + "/" + path, {
            method,
            headers: { "X-API-Key": key, "X-NotifyVN-Binding": pair, "Content-Type": "application/json" },
            body: method === "PUT" ? JSON.stringify({ token: devToken, projectId: "notify-demo" }) : undefined
          });
        assert.equal((await native("GET", "fcm", writer.key)).status, 403);
        assert.deepEqual((await (await native()).json()).data, { enabled: false });
        const config = await manage(root + "/config", "PUT", { android, account, revision: "new" });
        assert.equal(config.status, 200, config.payload.message);
        assert.equal(config.payload.data.enabled, false);
        assert.equal(JSON.stringify(config.payload).includes("PRIVATE KEY"), false);
        assert.ok((await Config.findById("notifyvn").select("+encrypted")).encrypted.startsWith("v"));
        const originalSend = fb.send;
        const calls = [];
        let result = "accepted";
        fb.send = async (_cfg, _revision, device) => {
          calls.push(device);
          return result;
        };
        try {
          let revision = config.payload.data.revision;
          assert.equal((await manage(root + "/state", "PUT", { revision, enabled: true })).status, 409);
          const checked = await manage(root + "/check", "POST", { revision });
          assert.equal(checked.status, 200);
          assert.deepEqual(calls, [undefined]);
          assert.equal((await manage(root + "/state", "PUT", { revision, enabled: true })).status, 409);
          const enabled = await manage(root + "/state", "PUT", {
            revision: checked.payload.data.revision,
            enabled: true
          });
          assert.equal(enabled.status, 200);
          revision = enabled.payload.data.revision;
          const client = (await (await native()).json()).data;
          assert.equal(client.client.projectId, "notify-demo");
          assert.equal(JSON.stringify(client).includes("private_key"), false);
          assert.equal((await native("PUT")).status, 200);
          const current = await require("../../models/ApiKey").findById(fcmDevice.id).select("+fcm").lean();
          assert.equal(require("../../services/secretCrypto").decrypt(current.fcm.encrypted), devToken);
          const list = (await manage(root + "/devices?page=1&q=phone")).payload.data;
          assert.equal(list.total, 1);
          assert.equal(JSON.stringify(list).includes(devToken), false);
          assert.equal(JSON.stringify(list).includes(current.fcm.encrypted), false);
          const target = root + "/devices/" + list.items[0].id;
          assert.equal((await manage(target + "/test", "POST", { revision })).status, 200);
          assert.equal(calls[1], devToken);
          assert.equal(
            (await native("GET", "snapshot", fcmDevice.key, require("node:crypto").randomUUID())).status,
            409
          );
          const snapshot = (await (await native("GET", "snapshot")).json()).data;
          assert.ok(snapshot.items.some(x => x.title === "Firebase" && !x.message.includes("fcm.")));
          assert.equal((await manage(target, "PUT", { revision, blocked: true })).status, 200);
          assert.equal((await native("PUT")).status, 409);
          assert.equal((await native("GET", "snapshot")).status, 409);
          assert.equal((await manage(target + "/test", "POST", { revision })).status, 409);
          assert.equal((await manage(target, "PUT", { revision, blocked: false })).status, 200);
          result = "network";
          assert.equal((await sendApi(writer.key, { ...payload, eventId: "push-failure" })).status, 200);
          await until(async () => await Log.exists({ action: "sync", ok: false }));
          assert.ok(await Log.exists({ action: "sync", ok: false }));
          const logs = (await manage(root + "/logs?page=1")).payload.data;
          assert.ok(logs.items.some(x => x.ok && x.action === "test"));
          assert.doesNotMatch(JSON.stringify(logs), /PRIVATE_NOTIFY_TEXT|PRIVATE KEY/);
          assert.equal(JSON.stringify(logs).includes(devToken), false);
          result = "unregistered";
          assert.equal((await manage(target + "/test", "POST", { revision })).status, 502);
          assert.equal((await native("GET", "snapshot")).status, 409);
          assert.equal((await native("PUT")).status, 200);
          assert.equal((await native("DELETE")).status, 200);
          assert.equal((await native("GET", "snapshot")).status, 409);
          assert.equal((await native("PUT")).status, 200);
          await services.auth.revokeApiKey(operator.user._id, fcmDevice.id);
          assert.equal((await native()).status, 401);
          assert.equal((await manage(root + "/devices?page=1")).payload.data.total, 0);
          assert.equal((await manage(root + "/state", "PUT", { revision, enabled: false })).status, 200);
        } finally {
          fb.send = originalSend;
        }
        const monitor = (await register(operator, system)).payload.data;
        const health = await issue(operator, monitor);
        const tool = { name: "system_health", arguments: {} };
        const ready = await call(health.access_token, "tools/call", tool);
        assert.equal(ready.status, 200);
        assert.deepEqual(Object.keys((await ready.json()).result.structuredContent).sort(), [
          "observedAt",
          "ready",
          "stale"
        ]);
        const probe = token => call(token, "tools/call", tool);
        const record = audit.record;
        // Fail closed even with a valid token when the durable receipt cannot be saved.
        try {
          audit.record = async () => {
            throw new Error("PRIVATE_AUDIT_ERROR");
          };
          const unavailable = await probe(health.access_token);
          assert.equal(unavailable.status, 503);
          assert.doesNotMatch(await unavailable.text(), /ready|PRIVATE_/);
        } finally {
          audit.record = record;
        }
        // Revoke during receipt persistence, after the tool read but before delivery.
        try {
          audit.record = async (req, entry, options) => {
            if (entry.action === "mcp.request" && entry.metadata.decision === "allow")
              await Registration.updateOne({ _id: monitor.id }, { $unset: { grant: 1 } });
            return record(req, entry, options);
          };
          const rejected = await probe(health.access_token);
          assert.equal(rejected.status, 401);
          assert.doesNotMatch(await rejected.text(), /ready/);
        } finally {
          audit.record = record;
        }
        const quota = await issue(operator, monitor);
        await Registration.updateOne(
          { _id: monitor.id },
          { $set: { requests: Array.from({ length: 28 }, () => new Date()) } }
        );
        const concurrent = await Promise.all(Array.from({ length: 5 }, () => probe(quota.access_token)));
        assert.equal(concurrent.filter(r => r.status === 200).length, 2);
        assert.equal(concurrent.filter(r => r.status === 429 && r.headers.get("retry-after") === "60").length, 3);
        const rotation = await post(issuer.token_endpoint, {
          ...refresh,
          client_id: monitor.id,
          refresh_token: quota.refresh_token
        });
        assert.equal(rotation.status, 200);
        const nextGrant = await rotation.json();
        assert.equal((await probe(nextGrant.access_token)).status, 429);
        assert.equal(
          (await post(issuer.revocation_endpoint, { client_id: monitor.id, token: nextGrant.refresh_token })).status,
          200
        );
        assert.equal((await call(nextGrant.access_token, "tools/list")).status, 401);
        const reconnect = await issue(operator, monitor);
        const pending = await authorize(monitor);
        async function toggle(enabled) {
          const { revision } = (await operator.call()).payload.data;
          assert.equal((await operator.call("/policy", "PUT", { enabled, revision })).status, 200);
        }
        await toggle(false);
        assert.equal((await operator.call("/clients/" + monitor.id + "/preview", "POST", {})).status, 403);
        await toggle(true);
        assert.equal((await call(reconnect.access_token, "tools/list")).status, 401);
        assert.equal((await decide(operator, pending.request, true)).status, 404);
        const activeBeforeHalt = await issue(operator, monitor);
        const stop = async action => {
          const { revision, operationsRevision } = (await operator.call()).payload.data;
          return operator.call("/control", "PUT", { action, revision, operationsRevision });
        };
        assert.equal((await stop("haltAll")).status, 200);
        assert.equal((await call(activeBeforeHalt.access_token, "tools/list")).status, 401);
        assert.equal((await operator.call()).payload.data.halted, true);
        assert.equal((await stop("releaseHalt")).status, 200);
        assert.equal((await operator.call()).payload.data.enabled, false);
        await toggle(true);
        assert.equal((await call(activeBeforeHalt.access_token, "tools/list")).status, 401);
        const finalGrant = await issue(operator, monitor);
        const privateView = await operator.call();
        assert.equal(privateView.status, 200);
        assert.ok(privateView.payload.data.clients[0].authorizedUntil);
        const verified = await services.auth.verifySession(operator.token);
        const device = (await Session.findById(verified.sessionId).lean()).adminDevice;
        await Device.updateOne({ _id: device }, { $set: { revokedAt: new Date() } });
        assert.equal((await call(finalGrant.access_token, "tools/list")).status, 403);
        assert.equal((await operator.call("/clients/" + monitor.id, "DELETE")).status, 403);
        const logs = await Audit.find({ resource: "mcp" }).lean();
        assert.ok(logs.some(e => e.action === "mcp.request"));
        const serialized = JSON.stringify([logs, privateView.payload]);
        assert.doesNotMatch(
          serialized,
          /PRIVATE_|sensitive@|accessHash|refreshHash|codeHash|code_verifier|usedRefresh/
        );
        for (const value of [health.access_token, health.refresh_token, health.exchange.code, pending.request])
          assert.ok(!serialized.includes(value));
        assert.equal(await Registration.countDocuments({ _id: monitor.id }), 1);
      } finally {
        sockets.forEach(s => s.ws.close());
        services.realtime.close();
        await new Promise(resolve => server.close(resolve));
        await require("../../services/eventDeliveries").stop();
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
      }
    }
  );

test(
  "MCP agent requires affirmative scheduling, isolates profiles and claims each due observation once",
  {
    timeout: 60000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci MongoDB"
  },
  async t => {
    const { Agent } = require("../../models/Mcp");
    const agents = require("../../services/mcp/agents");
    const Profile = require("../../models/AdminAssistantProfile");
    const Usage = require("../../models/AdminAssistantUsage");
    t.after(() => require("../../middleware/rateLimit").reset());
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_mcp_reports_" + randomBytes(8).toString("hex") });
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const server = createApp().listen(0, "127.0.0.1");
    services.realtime.init(server);
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
      const make = async role => {
        const user = await User.create({
          name: role,
          role,
          username: "mcp_report_" + role,
          email: role + "@example.invalid",
          passwordHash: "unused",
          permissions: { admin: ["mcp.write", "system.write"] },
          settings: { loginAlerts: false }
        });
        const { token } = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "MCP reports" });
        const { request } = await httpClient(base, token);
        const { sessionId } = await services.auth.verifySession(token);
        return {
          user,
          token,
          sessionId,
          call: (path = "", method, body) => request(admin + "/agents" + path, method, body)
        };
      };
      const owner = await make("admin"),
        other = await make("user");
      let ready = false;
      t.mock.method(require("../../services/health"), "ready", () => ({ ready, timestamp: new Date().toISOString() }));
      t.mock.method(require("../../services/backup"), "list", async () => []);
      const notify = t.mock.method(require("../../services/notifyVn"), "send", async () => ({ id: otherId() }));
      const provider = t.mock.method(require("../../services/adminAssistantProvider"), "complete", async () => ({
        content: JSON.stringify({ focus: "readiness" }),
        calls: [],
        usage: { known: true, inputTokens: 90, outputTokens: 5 }
      }));
      const profile = await Profile.create({
        name: "Testing",
        model: "lab",
        protocol: "responses",
        baseUrl: "https://example.invalid",
        authMode: "none",
        enabled: true,
        revision: 1,
        dailyRequests: 1,
        dailyTokens: 10000
      });
      const ai = { id: String(profile._id), revision: 1, shareAggregates: true };
      const args = { revision: null, background: true, interval: 1, notify: true, ai };
      const view = async kind => (await owner.call()).payload.data.items.find(r => r.kind === kind);
      const due = kind => Agent.updateOne({ kind }, { $set: { nextAt: new Date(Date.now() - 1000) } });
      assert.equal(await Agent.countDocuments(), 0);
      assert.equal((await owner.call("/health", "PUT", args)).status, 403);
      for (const user of [owner, other]) {
        await approve(user.token);
        await Session.updateOne({ _id: user.sessionId }, { $set: { reauthenticatedAt: new Date() } });
      }
      assert.equal((await other.call()).payload.data.profiles.length, 0);
      assert.equal((await other.call("/health", "PUT", args)).status, 403);
      assert.equal((await other.call("/health", "PUT", { ...args, notify: false })).status, 409);
      assert.equal((await other.call("/backups", "PUT", { ...args, notify: false, ai: undefined })).status, 403);
      assert.equal((await owner.call("/health", "PUT", { ...args, background: false })).status, 400);
      assert.equal(
        (await owner.call("/health", "PUT", { ...args, ai: { ...ai, shareAggregates: false } })).status,
        400
      );
      assert.equal((await owner.call("/health", "PUT", { ...args, ai: { ...ai, revision: 2 } })).status, 409);
      assert.equal((await owner.call("/health", "PUT", args)).status, 200);
      assert.equal((await owner.call("/health", "PUT", args)).status, 409);
      assert.equal(await Policy.countDocuments(), 0);
      assert.equal(provider.mock.callCount(), 0);
      const { revision } = await view("health");
      assert.equal((await other.call("/health/" + revision, "DELETE")).status, 409);
      await due("health");
      await Promise.all([agents.tick(), agents.tick()]);
      const health = await view("health");
      assert.equal(health.state, "done");
      assert.equal(health.history.length, 1);
      assert.equal(health.history[0].mode, "ai");
      assert.equal(health.history[0].focus, "readiness");
      assert.equal(health.history[0].delivery, "sent");
      assert.equal(provider.mock.callCount(), 1);
      const input = provider.mock.calls[0].arguments[1];
      assert.deepEqual(input.tools, []);
      assert.deepEqual(JSON.parse(input.messages[0].content), { metrics: { ready: false }, issues: ["readiness"] });
      assert.equal((await Usage.findOne({ owner: owner.user._id }).lean()).chargedTokens, 95);
      assert.equal(notify.mock.callCount(), 1);
      assert.equal(String(notify.mock.calls[0].arguments[0]), String(owner.user._id));
      await due("health");
      await agents.tick();
      assert.equal((await view("health")).history[0].mode, "budget");
      assert.equal(provider.mock.callCount(), 1);
      assert.equal(notify.mock.callCount(), 1);
      ready = true;
      const runs = await Promise.all([1, 2].map(() => owner.call("/health/run", "POST", { revision })));
      assert.deepEqual(runs.map(x => x.status).sort(), [200, 409]);
      assert.equal(notify.mock.callCount(), 2);
      assert.equal((await view("health")).history[0].focus, "clear");
      assert.equal(
        (await other.call()).payload.data.items.some(i => i.enabled),
        false
      );
      await Profile.updateOne({ _id: profile._id }, { $inc: { revision: 1 } });
      await due("health");
      await agents.tick();
      assert.equal((await view("health")).state, "revoked");
      assert.equal(provider.mock.callCount(), 1);
      const daily = { background: true, notify: false, hour: 8, revision: null };
      assert.equal((await owner.call("/daily", "PUT", daily)).status, 200);
      const summary = await view("daily");
      assert.equal(new Date(summary.nextAt).getUTCHours(), 1);
      await due("daily");
      await agents.tick();
      const report = (await view("daily")).history[0];
      assert.equal(report.mode, "local");
      assert.equal(report.focus, "backup");
      assert.equal(report.metrics.backups, 0);
      assert.equal(report.metrics.expiring, 0);
      assert.equal(report.metrics.active, 0);
      assert.equal((await owner.call("/daily/" + summary.revision, "DELETE")).status, 200);
      assert.equal((await owner.call("/daily/run", "POST", { revision: summary.revision })).status, 409);
      assert.equal((await owner.call("/daily", "PUT", { ...daily, revision: summary.revision })).status, 409);
      const pauseProfile = await Profile.create({
        name: "Stop",
        model: "lab",
        protocol: "responses",
        baseUrl: "https://example.invalid",
        authMode: "none",
        enabled: true,
        revision: 1,
        dailyRequests: 5
      });
      assert.equal(
        (await owner.call("/backups", "PUT", { ...args, ai: { ...ai, id: String(pauseProfile._id) } })).status,
        200
      );
      const stopping = await view("backups");
      let paused;
      provider.mock.mockImplementationOnce(async () => {
        paused = await owner.call("/backups/" + stopping.revision, "DELETE");
        return { content: '{"focus":"backup"}', calls: [], usage: { known: true, inputTokens: 80, outputTokens: 5 } };
      });
      await due("backups");
      await agents.tick();
      assert.equal(paused.status, 200);
      assert.equal((await view("backups")).state, "paused");
      assert.deepEqual((await view("backups")).history, []);
      assert.equal(notify.mock.callCount(), 2);
      assert.equal((await owner.call("/connections", "PUT", { ...args, ai: undefined })).status, 200);
      const { adminDevice } = await Session.findById(owner.sessionId).lean();
      await Device.updateOne({ _id: adminDevice }, { $set: { revokedAt: new Date() } });
      await due("connections");
      await agents.tick();
      assert.equal((await Agent.findOne({ kind: "connections" }).lean()).enabled, false);
      assert.equal(notify.mock.callCount(), 2);
      assert.doesNotMatch(
        JSON.stringify(await Audit.find({ action: /^mcp\.agent/ }).lean()),
        /profileRevision|apiKey|example.invalid|PRIVATE/
      );
    } finally {
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await require("../../services/eventDeliveries").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
