const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ZipFile } = require("yazl");
const pkg = require("../../services/addons/package");
const governance = require("../../services/addons/governance");
const runtime = require("../../services/addons/runtime");
const native = require("../../services/addons/native");
const example = require("../../services/addons/example");

async function zip(files) {
  const archive = new ZipFile();
  for (const [name, value] of Object.entries(files)) archive.addBuffer(Buffer.from(value), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    archive.outputStream.on("data", chunk => chunks.push(chunk));
    archive.outputStream.on("error", reject);
    archive.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  archive.end();
  return result;
}

test("official addon content digest is stable and independently trusted", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  const first = await pkg.inspect(await example("personal-notes"));
  t.mock.timers.tick(2000); // ZIP timestamps have two-second resolution.
  const second = await pkg.inspect(await example("personal-notes"));

  assert.match(first.contentDigest, /^[a-f0-9]{64}$/);
  assert.equal(first.contentDigest, second.contentDigest);
  assert.notEqual(first.digest, second.digest);

  const trust = await governance.trustStatus(first);
  assert.equal(trust.trusted, true);
  assert.equal(trust.source, "official");
  assert.equal(trust.allowNative, true);
});

test("capability diff fingerprints privileged update changes", async () => {
  const current = pkg.manifest(await example.manifest("personal-notes"));
  const incoming = pkg.manifest({
    ...current,
    version: "9.9.9",
    permissions: [...current.permissions, "notifications:own"],
    dataVersion: current.dataVersion + 1,
    dataCompatibility: [current.dataVersion + 1]
  });
  const diff = governance.capabilityDiff(current, incoming);

  assert.deepEqual(diff.addedPermissions, ["notifications:own"]);
  assert.equal(diff.dataVersionChanged, true);
  assert.equal(diff.requiresApproval, true);
  assert.match(diff.fingerprint, /^[a-f0-9]{64}$/);

  const same = governance.capabilityDiff(current, { ...current, version: "9.9.8" });
  assert.equal(same.requiresApproval, false);
});

test("resource budgets preserve large native uploads while bounding workers", async () => {
  const native = pkg.manifest(await example.manifest("file-manager"));
  const worker = pkg.manifest({
    ...(await example.manifest("personal-notes")),
    native: undefined,
    display: undefined
  });

  assert.equal(governance.budget(native).uploadBytes, 32 * 1024 * 1024);
  assert.equal(governance.budget(native).runtimeMs, 30000);
  assert.equal(governance.budget(worker).uploadBytes, 8 * 1024 * 1024);
  assert.equal(governance.budget(worker).runtimeMs, 5000);
});

test("native cron and job capabilities are explicit and quota-bound", async () => {
  const definition = pkg.manifest({
    ...(await example.manifest("personal-notes")),
    permissions: [...new Set([...(await example.manifest("personal-notes")).permissions, "cron:manage"])]
  });
  const host = native.context({ _id: "cron-host-fixture", manifest: definition }, os.tmpdir());
  try {
    const limit = governance.budget(definition).cronEntries;
    const ids = [];
    for (let index = 0; index < limit; index++) ids.push(host.services.cron.every(5, async () => {}));
    assert.throws(
      () => host.services.cron.every(5, async () => {}),
      error => error.statusCode === 429
    );
    for (const id of ids) assert.equal(host.services.cron.clear(id), true);
  } finally {
    host.release();
  }

  const worker = {
    ...(await example.manifest("personal-notes")),
    native: undefined,
    display: undefined
  };
  assert.throws(() => pkg.manifest({ ...worker, permissions: ["cron:manage"] }));
  assert.throws(() => pkg.manifest({ ...worker, permissions: ["jobs:enqueue"] }));
});

test("data compatibility is explicit and invalid declarations fail closed", async () => {
  const base = {
    ...(await example.manifest("personal-notes")),
    native: undefined,
    display: undefined
  };
  const current = pkg.manifest({ ...base, dataVersion: 1, dataCompatibility: [1] });
  const compatible = pkg.manifest({ ...base, version: "9.0.0", dataVersion: 2, dataCompatibility: [1, 2] });
  const incompatible = pkg.manifest({ ...base, version: "9.0.1", dataVersion: 2, dataCompatibility: [2] });

  assert.equal(governance.migrationCompatibility(current, compatible).migrationRequired, false);
  assert.equal(governance.migrationCompatibility(current, incompatible).migrationRequired, true);
  assert.throws(() => pkg.manifest({ ...base, dataVersion: 0 }));
  assert.throws(() => pkg.manifest({ ...base, dataVersion: 2, dataCompatibility: [1] }));
});

test("content digest changes when executable addon content changes", async () => {
  const manifest = pkg.manifest({
    id: "governance-fixture",
    name: "Governance fixture",
    version: "1.0.0",
    description: "Fixture",
    core: ">=1.0.0",
    apiVersion: 1,
    access: "user",
    entry: "server.js",
    ui: "ui.js",
    permissions: [],
    settings: []
  });
  const first = await pkg.inspect(
    await zip({
      "addon.json": JSON.stringify(manifest),
      "server.js": "exports.handle=async()=>({ok:true});",
      "ui.js": ""
    })
  );
  const second = await pkg.inspect(
    await zip({
      "addon.json": JSON.stringify(manifest),
      "server.js": "exports.handle=async()=>({ok:false});",
      "ui.js": ""
    })
  );
  assert.notEqual(first.contentDigest, second.contentDigest);
});

test("worker packages fail closed for undeclared network and dangerous Node builtins", async () => {
  const base = {
    id: "worker-security-fixture",
    name: "Worker security fixture",
    version: "1.0.0",
    description: "Fixture",
    core: ">=1.0.0",
    apiVersion: 1,
    access: "user",
    entry: "server.js",
    ui: "ui.js",
    permissions: [],
    settings: []
  };

  await assert.rejects(
    pkg.inspect(
      await zip({
        "addon.json": JSON.stringify(base),
        "server.js": "const https=require('https'); exports.handle=async()=>({ok:Boolean(https)});",
        "ui.js": ""
      })
    )
  );

  await assert.rejects(
    pkg.inspect(
      await zip({
        "addon.json": JSON.stringify({ ...base, permissions: ["network:outbound"] }),
        "server.js": "const https=require('https'); exports.handle=async()=>({ok:Boolean(https)});",
        "ui.js": ""
      })
    )
  );

  for (const source of [
    "const fs=require('fs'); exports.handle=async()=>fs.readFileSync('/etc/passwd','utf8');",
    "const cp=require('child_process'); exports.handle=async()=>cp.execSync('true').toString();",
    "const name='fs'; const x=require(name); exports.handle=async()=>Boolean(x);"
  ])
    await assert.rejects(
      pkg.inspect(
        await zip({
          "addon.json": JSON.stringify(base),
          "server.js": source,
          "ui.js": ""
        })
      )
    );
});

test("network capability is host-mediated, SSRF-guarded and request-budgeted", async () => {
  const definition = pkg.manifest({
    id: "network-fixture",
    name: "Network fixture",
    version: "1.0.0",
    description: "Fixture",
    core: ">=1.0.0",
    apiVersion: 1,
    access: "user",
    entry: "server.js",
    ui: "ui.js",
    permissions: ["network:outbound"],
    settings: []
  });
  const denied = { ...definition, permissions: [] };
  await assert.rejects(
    runtime.hostCall(denied, { id: "u", role: "user" }, "networkRequest", [{ url: "https://example.com" }]),
    /permission/i
  );

  const state = { networkRequests: 0 };
  for (let attempt = 0; attempt < governance.budget(definition).networkRequests; attempt++)
    await assert.rejects(
      runtime.hostCall(definition, { id: "u", role: "user" }, "networkRequest", [{ url: "http://127.0.0.1/" }], state),
      error => error.statusCode === 400
    );
  await assert.rejects(
    runtime.hostCall(definition, { id: "u", role: "user" }, "networkRequest", [{ url: "http://127.0.0.1/" }], state),
    error => error.statusCode === 429
  );
});

test("worker permission model hides production env and blocks filesystem reads outside addon root", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "addon-permission-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const definition = pkg.manifest({
    id: "permission-fixture",
    name: "Permission fixture",
    version: "1.0.0",
    description: "Fixture",
    core: ">=1.0.0",
    apiVersion: 1,
    access: "user",
    entry: "server.js",
    ui: "ui.js",
    permissions: [],
    settings: []
  });

  const previous = process.env.P6_TEST_SECRET;
  process.env.P6_TEST_SECRET = "must-not-leak";
  try {
    await fs.writeFile(
      path.join(dir, "server.js"),
      "exports.handle=async()=>({secret:process.env.P6_TEST_SECRET,nodeEnv:process.env.NODE_ENV});"
    );
    const envResult = await runtime.run(dir, definition, {});
    assert.equal(envResult.secret, undefined);
    assert.equal(typeof envResult.nodeEnv, "string");

    await fs.writeFile(
      path.join(dir, "server.js"),
      "const fs=require('fs'); exports.handle=async()=>fs.readFileSync('/etc/passwd','utf8');"
    );
    await assert.rejects(runtime.run(dir, definition, {}), /permission|restricted|Access/i);
  } finally {
    if (previous === undefined) delete process.env.P6_TEST_SECRET;
    else process.env.P6_TEST_SECRET = previous;
  }
});
