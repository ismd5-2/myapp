const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const http = require("node:http");
const { createRequire } = require("node:module");
const policy = require("../../services/accountControl");
const permissions = require("../../services/permissionEngine");
const documents = require("../../services/databaseDocuments");
const root = path.resolve(__dirname, "../..");

test("delegated user management cannot modify an administrator", () => {
  const delegate = { role: "user", permissions: { admin: ["users.write"] } };
  assert.throws(() => policy.assertManage(delegate, { role: "admin" }), { statusCode: 403 });
  assert.doesNotThrow(() => policy.assertManage(delegate, { role: "user" }));
  assert.doesNotThrow(() => policy.assertManage({ role: "admin" }, { role: "admin" }));
  assert.throws(() => policy.assertManage({ role: "user" }, { role: "user" }), { statusCode: 403 });
});

test("routing case cannot change a required grant", () => {
  for (const [method, suffix, grant] of [
    ["POST", "/users/id/password", "users.write"],
    ["PATCH", "/users/id/2fa", "users.write"],
    ["POST", "/core/database-explorer/document/delete", "database.delete"],
    ["POST", "/core/database-explorer/governance/approve", "database.governance.approve"],
    ["GET", "/configs", "settings.read"]
  ]) {
    for (const value of [suffix, suffix.toUpperCase()])
      assert.equal(permissions.forRequest({ method, originalUrl: "/api/admin" + value }), grant);
  }
});

test("raw CRUD refuses core account, policy, credential and financial collections", () => {
  for (const name of [
    "users",
    "permissionroles",
    "configs",
    "wallets",
    "wallettransactions",
    "commerceorders",
    "commerceentitlements",
    "addonlocks",
    "authsessions"
  ]) {
    for (const variant of [name, name.toUpperCase()])
      assert.throws(() => documents.safeCollection(variant, true), { statusCode: 403 });
    assert.equal(documents.safeCollection(name), name, "masked reads remain available");
  }
  assert.equal(documents.safeCollection("custom_records", true), "custom_records");
});

test("new passwords are bounded by UTF-8 bytes before bcrypt can truncate", () => {
  const { assertNew } = require("../../services/passwordPolicy");
  assert.equal(assertNew("Ab3" + "x".repeat(69)).length, 72);
  for (const value of ["a".repeat(73), "ắ".repeat(24) + "different suffix", "😀".repeat(19)])
    assert.throws(() => assertNew(value), { statusCode: 400 });
  assert.doesNotThrow(() => assertNew("ắ trắng".repeat(3) + "2026"));
});

test("new passwords must clear the common, complexity and identity checks", () => {
  const { assertNew } = require("../../services/passwordPolicy");
  for (const weak of ["matkhautamthoi", "Password123", "1234567890", "aaaaaaaaaaaa"])
    assert.throws(
      () => assertNew(weak),
      error => error.i18nKey === "auth.password_too_common",
      weak
    );
  assert.throws(
    () => assertNew("alllowercaseonly"),
    error => error.i18nKey === "auth.password_too_simple"
  );
  assert.throws(
    () => assertNew("an.nguyen2026", { email: "an.nguyen@example.com" }),
    error => error.i18nKey === "auth.password_contains_identity"
  );
  assert.doesNotThrow(() => assertNew("Tr0ng-C0de#2026"));
});

test("session verification is reused only for the exact request and token", async () => {
  const auth = require("../../services/auth");
  const old = auth.verifySession;
  let calls = 0;
  auth.verifySession = async token => ({ token, count: ++calls });
  try {
    const request = {};
    const [a, b] = await Promise.all([auth.verifyRequest(request, "a"), auth.verifyRequest(request, "a")]);
    assert.equal(a, b);
    assert.equal(calls, 1);
    await auth.verifyRequest(request, "b");
    await auth.verifyRequest({}, "a");
    assert.equal(calls, 3);
  } finally {
    auth.verifySession = old;
  }
});

test("SSR translator snapshots managed state rather than checking disk per key", () => {
  const i18n = require("../../services/i18n");
  const original = fs.statSync;
  let stats = 0;
  fs.statSync = function (file, ...args) {
    if (String(file).endsWith("managed.json")) stats++;
    return original.call(this, file, ...args);
  };
  try {
    const translate = i18n.translator("vi");
    const initial = stats;
    for (let i = 0; i < 100; i++) assert.notEqual(translate("common.cancel"), "common.cancel");
    assert.equal(stats, initial);
    assert.match(translate("auth.password_min", { min: 8 }), /8/);
  } finally {
    fs.statSync = original;
  }
});

test("locale v2 lock recovers after its stale threshold, preserving fresh writers", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-locales-"));
  const old = process.env.LOCALES_RUNTIME_DIR;
  process.env.LOCALES_RUNTIME_DIR = dir;
  const store = require("../../services/localeStore");
  try {
    const lock = path.join(dir, ".write-lock-v2");
    fs.mkdirSync(lock);
    assert.throws(() => store.update(() => {}), { statusCode: 409 });
    const past = new Date(Date.now() - 600000);
    fs.utimesSync(lock, past, past);
    store.update(state => {
      state.keys.push({ key: "custom.audit", values: { vi: "Đã lưu" } });
    });
    assert.equal(store.read().keys[0].key, "custom.audit");
    assert.equal(fs.existsSync(lock), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    if (old === undefined) delete process.env.LOCALES_RUNTIME_DIR;
    else process.env.LOCALES_RUNTIME_DIR = old;
  }
});

test("network preview stops at its byte budget and has a deadline even for slow streams/DNS", async () => {
  const sourcePath = path.join(root, "examples/addons/_shared/services/web-inspector.js");
  const server = http
    .createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("abcdefgh");
      const timer = setInterval(() => res.write("more"), 10);
      res.once("close", () => clearInterval(timer));
    })
    .listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const scopedRequire = createRequire(sourcePath);
  let noDns = false,
    closed = false;
  const proxyHttp = {
    request(options, callback) {
      return http.request({ ...options, hostname: "127.0.0.1", port: server.address().port }, response => {
        response.once("close", () => {
          closed = true;
        });
        callback(response);
      });
    }
  };
  const module = { exports: {} };
  vm.runInNewContext(
    // Give the local HTTP connection time to deliver its first chunk on a busy runner.
    fs.readFileSync(sourcePath, "utf8").replace("const TIMEOUT_MS = 10000;", "const TIMEOUT_MS = 1000;"),
    {
      module,
      exports: module.exports,
      Buffer,
      URL,
      process,
      setTimeout,
      clearTimeout,
      AbortController,
      AbortSignal,
      require: name =>
        name === "node:http"
          ? proxyHttp
          : name === "node:dns/promises"
            ? {
                lookup: () =>
                  noDns ? new Promise(() => {}) : Promise.resolve([{ address: "93.184.216.34", family: 4 }])
              }
            : scopedRequire(name)
    }
  );
  const inspector = module.exports({ services: { AppError: require("../../services/appError") } });
  try {
    const result = await inspector.fetchText("http://fixture.example/", { maxBytes: 8 });
    assert.equal(result.body, "abcdefgh");
    assert.equal(result.truncated, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(closed, true);
    await assert.rejects(inspector.fetchText("http://fixture.example/", { maxBytes: 65536 }), { statusCode: 504 });
    noDns = true;
    await assert.rejects(inspector.fetchText("http://fixture.example/"), { statusCode: 504 });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("all packaged inspector components use the same fixed shared primitive", async () => {
  const pkg = require("../../services/addons/package");
  const example = require("../../services/addons/example");
  const expected = fs.readFileSync(path.join(root, "examples/addons/_shared/services/web-inspector.js"), "utf8");
  const artifact = await pkg.inspect(await example("website-inspector"));
  for (const id of ["meta-checker", "robots-sitemap", "technology-detector", "website-screenshot", "source-viewer"])
    assert.equal(artifact.files.get("components/" + id + "/services/web-inspector.js").toString(), expected);
});

test("SSH refuses an unpinned host before creating any client connection", async () => {
  const ssh = require("../../services/sshTerminal");
  await assert.rejects(
    ssh.connect(
      { id: "fixture", connected: true, data: { role: "admin", userId: "a" } },
      {
        host: "127.0.0.1",
        username: "root",
        password: "fixture"
      }
    ),
    { statusCode: 400 }
  );
});

test("addon leases renew beyond 60 seconds and reject lost or expired ownership", async () => {
  const sourcePath = path.join(root, "services/addons/manager.js");
  const nodeRequire = createRequire(sourcePath);
  let now = Date.now(),
    heartbeat,
    matches = 1,
    updates = 0;
  const deleted = [];
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const locks = {
    async deleteOne(filter) {
      deleted.push(filter);
    },
    async create() {},
    async exists() {
      return false;
    },
    async updateOne(filter, patch) {
      assert.equal(typeof filter.token, "string");
      assert.equal(filter.expiresAt.$gt.getTime(), now);
      assert.equal(patch.$set.expiresAt.getTime(), now + 60000);
      updates++;
      return { matchedCount: matches };
    }
  };
  const sandbox = {
    require: name => (name === "../../models/AddonLock" ? locks : nodeRequire(name)),
    module: { exports: {} },
    __dirname: path.dirname(sourcePath),
    process,
    Buffer,
    Date: Clock,
    setInterval(fn, ms) {
      assert.equal(ms, 10000);
      heartbeat = fn;
      return { unref() {} };
    },
    clearInterval() {},
    setTimeout
  };
  vm.runInNewContext(fs.readFileSync(sourcePath, "utf8"), sandbox, { filename: sourcePath });
  const manager = sandbox.module.exports;
  await manager.withLock("file-manager", async guard => {
    for (let i = 0; i < 8; i++) {
      now += 10000;
      heartbeat();
      await new Promise(resolve => setImmediate(resolve));
      guard.assert();
    }
    assert.equal(updates, 8, "ownership remains valid past the original minute");
  });
  matches = 0;
  await assert.rejects(
    manager.withLock("file-manager", async guard => {
      now += 10000;
      heartbeat();
      await new Promise(resolve => setImmediate(resolve));
      guard.assert();
    }),
    { statusCode: 409 }
  );
  await assert.rejects(
    manager.withLock("file-manager", async guard => {
      now += 60001;
      guard.assert();
    }),
    { statusCode: 409 }
  );
  assert.equal(deleted.filter(filter => filter.token).length, 3, "release always fences by owner token");
});

test("backup/storage leases cannot renew after expiry or continue after losing ownership", async () => {
  const filename = path.join(root, "services/operationLock.js");
  const load = createRequire(filename);
  let now = Date.now(),
    heartbeat,
    match = 1,
    updates = 0;
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const locks = {
    async findOneAndUpdate() {},
    async updateOne(filter) {
      assert.ok(filter.owner);
      assert.equal(filter.expiresAt.$gt.getTime(), now);
      updates++;
      return { matchedCount: match };
    },
    async deleteOne(filter) {
      assert.ok(filter.owner);
    }
  };
  const box = {
    require: name => (name === "../models/OperationLock" ? locks : load(name)),
    module: { exports: {} },
    Date: Clock,
    setInterval(fn) {
      heartbeat = fn;
      return { unref() {} };
    },
    clearInterval() {}
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), box, { filename });
  const lock = box.module.exports;
  await lock.run("backup", async guard => {
    now += 10000;
    heartbeat();
    await new Promise(resolve => setImmediate(resolve));
    guard.assert();
  });
  assert.equal(updates, 1);
  await assert.rejects(
    lock.run("backup", async guard => {
      now += 120001;
      heartbeat();
      guard.assert();
    }),
    { statusCode: 409 }
  );
  assert.equal(updates, 1, "an expired owner never revives its lease");
  match = 0;
  await assert.rejects(
    lock.run("backup", async guard => {
      heartbeat();
      await new Promise(resolve => setImmediate(resolve));
      guard.assert();
    }),
    { statusCode: 409 }
  );
});
