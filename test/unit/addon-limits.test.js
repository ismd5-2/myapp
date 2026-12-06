"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const limits = require("../../services/addons/limits"),
  Model = require("../../models/AddonLimitPolicy"),
  governance = require("../../services/addons/governance"),
  pkg = require("../../services/addons/package"),
  example = require("../../services/addons/example");
test("addon policy values accept arbitrary safe nonnegative quotas and reject unsafe keys", () => {
  assert.equal(
    limits.values({ futureFeature: Number.MAX_SAFE_INTEGER, uploadBytes: 0 }).futureFeature,
    Number.MAX_SAFE_INTEGER
  );
  for (const value of [-1, 0.1, Infinity, Number.MAX_SAFE_INTEGER + 1, "10", null])
    assert.throws(() => limits.values({ uploadBytes: value }));
  for (const key of ["__proto__", "constructor", "prototype", "$set", "a b"])
    assert.throws(() => limits.values(JSON.parse('{"' + key + '":1}')));
  assert.equal(limits.scope("*"), "*");
  assert.equal(limits.scope("future-addon"), "future-addon");
  assert.throws(() => limits.scope("../users"));
});
test("declared quotas inherit by role, preserve zero and remain isolated across asynchronous requests", async () => {
  const original = Model.find;
  Model.find = () => ({
    lean: async () => [
      { _id: "*", standard: { bodyBytes: 123456, futureFeature: 7 }, admin: { bodyBytes: 0 } },
      { _id: "file-manager", standard: { fileMaxBytes: 42 }, admin: { fileMaxItems: 999999 } }
    ]
  });
  try {
    await limits.refresh();
    const manifest = pkg.manifest(await example.manifest("file-manager"));
    const user = governance.budget(manifest, { role: "user" }),
      admin = governance.budget(manifest, { role: "admin" });
    assert.equal(user.fileMaxBytes, 42);
    assert.equal(user.bodyBytes, 123456);
    assert.equal(user.futureFeature, 7);
    assert.equal(admin.fileMaxBytes, 0);
    assert.equal(admin.storageMaxBytes, 0);
    assert.equal(admin.uploadBytes, 0);
    assert.equal(admin.runtimeMs, 0);
    assert.equal(admin.fileMaxItems, 999999);
    const parallel = await Promise.all(
      ["admin", "user"].map(role =>
        limits.context.run({ user: { role } }, async () => {
          await new Promise(resolve => setImmediate(resolve));
          return governance.budget(manifest).fileMaxBytes;
        })
      )
    );
    assert.deepEqual(parallel, [0, 42]);
    const view = limits.describe(manifest);
    assert.equal(view.effective.standard.bodyBytes, 123456);
    assert.equal(view.effective.admin.bodyBytes, 0);
    assert.equal(governance.budget({ id: "future-addon" }, { role: "user" }).futureFeature, 7);
    assert.equal(limits.upper(manifest, "uploadBytes", 1, { role: "admin" }), Infinity);
    assert.equal(limits.exceeds(500000000, 0), false);
  } finally {
    Model.find = () => ({ lean: async () => [] });
    await limits.refresh();
    Model.find = original;
  }
});
test("addon manifest declares extensible SDK quotas without allowing malformed declarations", async () => {
  const base = await example.manifest("file-manager");
  assert.equal(
    pkg.manifest({
      ...base,
      limits: [{ key: "future_items", unit: "count", default: Number.MAX_SAFE_INTEGER, adminDefault: 0 }]
    }).limits[0].adminDefault,
    0
  );
  for (const limits of [
    [{ key: "future", unit: "bytes", default: -1 }],
    [{ key: "constructor", unit: "count", default: 1 }],
    [
      { key: "same", unit: "count", default: 1 },
      { key: "same", unit: "count", default: 2 }
    ]
  ])
    assert.throws(() => pkg.manifest({ ...base, limits }));
});
test("resource timers disable zero deadlines and do not overflow for large administrator values", async () => {
  const timer = require("../../services/addons/limitTimer"),
    warnings = [];
  const warning = item => warnings.push(item.name);
  process.on("warning", warning);
  let fired = false;
  const zero = timer.schedule(0, () => {
      fired = true;
    }),
    huge = timer.schedule(Number.MAX_SAFE_INTEGER, () => {
      fired = true;
    });
  try {
    assert.equal(zero, null);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(fired, false);
    assert.ok(!warnings.includes("TimeoutOverflowWarning"));
  } finally {
    timer.cancel(huge);
    process.off("warning", warning);
  }
});
test("large streamed uploads can outlive the normal body deadline while ordinary bodies time out", async () => {
  const http = require("node:http"),
    server = http.createServer((req, res) => {
      req.on("error", () => {});
      req.resume();
      req.on("end", () => res.end("ok"));
    });
  require("../../services/httpServerTimeouts")(server, { bodyMs: 30, idleMs: 1000 });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const send = (path, contentType, finishStream = false) =>
    new Promise((resolve, reject) => {
      const request = http.request(
        {
          hostname: "127.0.0.1",
          port: server.address().port,
          path,
          method: "POST",
          headers: { "content-type": contentType, "transfer-encoding": "chunked" }
        },
        response => {
          response.resume();
          response.on("end", () => resolve(response.statusCode));
        }
      );
      request.on("error", reject);
      request.setTimeout(2000, () => request.destroy(new Error("fixture response timed out")));
      if (finishStream) {
        server.once("request", () => {
          setTimeout(() => {
            if (!request.destroyed) request.end("b");
          }, 80);
        });
      }
      request.write("a");
    });
  try {
    assert.equal(await send("/ordinary", "application/json"), 408);
    assert.equal(await send("/api/addons/file-manager/files/upload", "application/octet-stream", true), 200);
    assert.equal(await send("/api/addons/file-manager/files/upload", "application/json"), 408);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
test("new quota-aware packages read legacy data and block unsafe rollback to truncating packages", async () => {
  for (const id of ["file-manager", "personal-notes", "url-shortener"]) {
    const current = pkg.manifest(await example.manifest(id));
    const legacy = { ...current, dataVersion: 1, dataCompatibility: [1] };
    assert.equal(current.dataVersion, 2);
    assert.equal(governance.migrationCompatibility(legacy, current).compatible, true);
    assert.equal(governance.migrationCompatibility(current, legacy).compatible, false);
  }
  const rollout = require("../../scripts/quangit-addon-limits-release");
  const before = { ...(await example.manifest("file-manager")), dataVersion: 1, permissions: ["public:share"] };
  assert.equal(
    rollout.reviewed("file-manager", governance.capabilityDiff(before, await example.manifest("file-manager"))),
    true
  );
  assert.equal(
    rollout.reviewed(
      "file-manager",
      governance.capabilityDiff(before, {
        ...(await example.manifest("file-manager")),
        permissions: ["public:share", "cron:manage", "network:outbound"]
      })
    ),
    false
  );
});
test("a delayed policy refresh cannot replace a newer snapshot", async () => {
  const original = Model.find,
    pending = [];
  Model.find = () => ({ lean: () => new Promise(resolve => pending.push(resolve)) });
  try {
    const older = limits.refresh(),
      newer = limits.refresh();
    pending[1]([{ _id: "*", standard: { uploadBytes: 222 } }]);
    await newer;
    pending[0]([{ _id: "*", standard: { uploadBytes: 111 } }]);
    await older;
    assert.equal(governance.budget({ id: "future-addon" }, { role: "user" }).uploadBytes, 222);
  } finally {
    Model.find = () => ({ lean: async () => [] });
    await limits.refresh();
    Model.find = original;
  }
});
