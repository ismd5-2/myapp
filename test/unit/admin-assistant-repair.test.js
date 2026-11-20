const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const service = require("../../services/adminAssistantRepair");
const Patch = require("../../models/AdminAssistantPatch");
const assistant = require("../../services/adminAssistant");
const development = require("../../services/adminAssistantDevelopment");
const updates = require("../../services/systemUpdates");
const audit = require("../../services/audit");
const identity = require("../../services/releaseIdentity");
const realtime = require("../../services/realtime");
const sha = "a".repeat(40),
  id = "b".repeat(24),
  owner = "c".repeat(24);
test("repair path and input scope exclude traversal, secret/auth and infrastructure files", () => {
  assert(service.allowedPath("public/js/notes.js"));
  assert(service.allowedPath("services/notes.js"));
  assert(service.allowedPath("test/unit/notes.test.js"));
  for (const value of [
    "../services/notes.js",
    "services/../notes.js",
    ".env",
    "package.json",
    "deploy.sh",
    ".github/workflows/ci.yml",
    "services/auth.js",
    "services/secretCrypto.js",
    "admin-assets/js/admin-assistant.js",
    "models/User.js",
    "models/ApiKey.js",
    "services/totp.js",
    "public/js/app.js",
    "admin-assets/js/admin-updates.js",
    "services/systemCiLive.js",
    "models/SystemCiLive.js",
    "routers/ciProgress.js",
    "test/unit/system-ci.test.js",
    "routers/index.js"
  ])
    assert.equal(service.allowedPath(value), false, value);
  assert.deepEqual(service.paths({ paths: ["services/notes.js"] }), ["services/notes.js"]);
  for (const value of [
    null,
    {},

    { paths: ["services/notes.js", "services/notes.js"] },
    { paths: ["services/notes.js"], command: "id" }
  ])
    assert.throws(() => service.paths(value));
});
test("source snapshots preserve bytes, reject symlinks, oversized files and configured secrets", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "repair-source-"));
  try {
    await fs.mkdir(path.join(dir, "services"));
    const file = path.join(dir, "services/notes.js");
    await fs.writeFile(file, "module.exports = 1;\n");
    const result = await service.sources(["services/notes.js"], dir);
    assert.equal(result[0].beforeHash, service.hash("module.exports = 1;\n"));
    await fs.symlink(file, path.join(dir, "services/link.js"));
    await assert.rejects(service.sources(["services/link.js"], dir));
    await fs.writeFile(file, "x".repeat(48001));
    await assert.rejects(service.sources(["services/notes.js"], dir));
    await fs.writeFile(file, "configured-private-key");
    await assert.rejects(service.sources(["services/notes.js"], dir, "configured-private-key"));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test("structured provider validates exact scope, output status and quota without echoing response bodies", async () => {
  const context = [{ path: "services/notes.js", beforeHash: service.hash("old\n"), content: "old\n" }];
  let request;
  const result = await service.provider(
    { model: "fixture", apiKey: "private-key" },
    { source: { title: "issue" } },
    context,
    async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [
            {
              type: "message",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({ summary: "repair", files: [{ path: "services/notes.js", content: "new\n" }] })
                }
              ]
            }
          ]
        })
      };
    }
  );
  assert.equal(request.url, "https://api.openai.com/v1/responses");
  const body = JSON.parse(request.options.body);
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  assert.equal(body.tools, undefined);
  assert.equal(result.files[0].before, "old\n");
  for (const value of [
    { summary: "x", files: [{ path: "services/auth.js", content: "new" }] },
    { summary: "x", files: [{ path: "services/notes.js", content: "old\n" }] },
    { summary: "x", files: [{ path: "services/notes.js", content: "new", command: "id" }] }
  ])
    assert.throws(() => service.validateResult(value, context));
  await assert.rejects(
    service.provider({ apiKey: "private-key" }, {}, context, async () => ({
      ok: false,
      status: 429,
      json: async () => ({ secret: "private-key" })
    })),
    e => e.statusCode === 429 && !e.message.includes("private-key")
  );
  await assert.rejects(
    service.provider({ apiKey: "private-key" }, {}, context, async () => ({
      ok: true,
      json: async () => ({ status: "incomplete" })
    }))
  );
});
test("owner/expiry lookup precedes host actions and rejects non-admin accounts", async t => {
  let filter;
  t.mock.method(Patch, "findOne", f => {
    filter = f;
    return { select: () => ({ lean: async () => null }) };
  });
  const host = t.mock.method(updates, "run", async () => assert.fail("host must not run"));
  await assert.rejects(
    service.apply({ user: { _id: owner, role: "admin" } }, id, { confirmed: true }),
    e => e.statusCode === 404
  );
  assert.equal(filter.owner, owner);
  assert(filter.expiresAt.$gt instanceof Date);
  assert.equal(host.mock.calls.length, 0);
  await assert.rejects(service.find({ user: { role: "moderator" } }, id), e => e.statusCode === 403);
});
test("apply audits before CAS, binds base SHA, submits bounded stdin once and preserves unknown outcomes", async t => {
  const item = {
    _id: id,
    brief: "d".repeat(24),
    baseSha: sha,
    status: "proposed",
    files: [{ path: "services/notes.js", beforeHash: "f".repeat(64), content: "new\n" }]
  };
  t.mock.method(Patch, "findOne", () => ({ select: () => ({ lean: async () => item }) }));
  t.mock.method(development, "find", async () => ({}));
  t.mock.method(identity, "current", () => ({ releaseSha: sha }));
  t.mock.method(realtime, "emitLocalUser", () => {});
  const order = [];
  let claims = 0;
  const log = t.mock.method(audit, "record", async () => {
    order.push("audit");
    return {};
  });
  t.mock.method(Patch, "updateOne", async (f, u) => {
    order.push("cas");
    if (f.status === "proposed") {
      claims++;
      return { modifiedCount: claims === 1 ? 1 : 0 };
    }
    return { modifiedCount: 1 };
  });
  const host = t.mock.method(updates, "run", async (command, input) => {
    order.push("host");
    assert.equal(command, "assistant-patch " + id + " " + sha);
    assert.equal(JSON.parse(input).files[0].before, undefined);
    throw Error("private details");
  });
  await service.apply({ user: { role: "admin", _id: owner } }, id, { confirmed: true });
  assert.deepEqual(order.slice(0, 3), ["audit", "cas", "host"]);
  assert.equal(host.mock.calls.length, 1);
  await service.apply({ user: { role: "admin", _id: owner } }, id, { confirmed: true });
  assert.equal(host.mock.calls.length, 1);
  log.mock.mockImplementation(async () => null);
  await assert.rejects(
    service.apply({ user: { role: "admin", _id: owner } }, id, { confirmed: true }),
    e => e.statusCode === 503
  );
  assert.equal(host.mock.calls.length, 1);
});
test("repair SSH commands accept only fixed operation ids and SHA, and input is disallowed for other commands", async () => {
  assert(updates.allowed("assistant-patch " + id + " " + sha));
  assert(updates.allowed("assistant-patch-status " + id));
  for (const value of [
    "assistant-patch " + id + " HEAD",
    "assistant-patch-status ../id",
    "assistant-patch " + id + " " + sha + ";id"
  ])
    assert.equal(updates.allowed(value), false);
  await assert.rejects(updates.run("check", "secret"), e => e.statusCode === 400);
  await assert.rejects(updates.run("assistant-patch " + id + " " + sha, "x".repeat(196609)), e => e.statusCode === 400);
});

test("automatic file selection sends only an allowed catalogue and validates returned paths", async () => {
  const result = await service.choosePaths(
    { model: "fixture", apiKey: "fixture-key" },
    { source: { title: "UI bug" } },
    async (_url, options) => {
      const body = JSON.parse(options.body),
        input = JSON.parse(body.input[0].content);
      assert(input.files.includes("admin-assets/js/audit-log.js"));
      assert(input.files.every(service.allowedPath));
      assert.equal(
        input.files.some(value => typeof value !== "string"),
        false
      );
      assert.equal(body.text.format.strict, true);
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: JSON.stringify({ paths: ["admin-assets/js/audit-log.js"] }) }]
            }
          ]
        })
      };
    }
  );
  assert.deepEqual(result, ["admin-assets/js/audit-log.js"]);
});
test("Full CI keeps a confirmed dispatch when status refresh fails and maps missing token", async t => {
  t.mock.method(identity, "current", () => ({ releaseSha: sha }));
  let calls = 0;
  const result = await updates.ciTrigger({
    runCommand: async command => {
      calls++;
      assert.equal(command, "ci-run " + sha);
      return { started: true, fullCi: { sha, status: "requested" } };
    },
    refresh: async () => {
      throw Error("status refresh failed");
    }
  });
  assert.equal(result.started, true);
  assert.equal(calls, 1);
  await assert.rejects(
    updates.ciTrigger({
      runCommand: async () => {
        throw Error("token_missing");
      }
    }),
    e => e.i18nKey === "system.ci_token_missing"
  );
  t.mock.method(identity, "current", () => ({ releaseSha: null }));
  await assert.rejects(
    updates.ciTrigger({ runCommand: async () => assert.fail("invalid identity must not dispatch") }),
    e => e.statusCode === 409
  );
});
test("host repair validation runs with PHP independently of production", t => {
  const { spawnSync } = require("node:child_process");
  if (spawnSync("php", ["-v"]).status !== 0) {
    t.skip("PHP CLI unavailable");
    return;
  }
  const result = spawnSync("php", ["scripts/admin-assistant-patch-host-test.php"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS: host path/);
});
