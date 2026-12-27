"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const { Readable } = require("node:stream");
const { EventEmitter } = require("node:events");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const Addon = require("../../models/Addon");
const AppError = require("../../services/appError");
const Policy = require("../../models/AddonLimitPolicy");
const AddonData = require("../../models/AddonData");
const limits = require("../../services/addons/limits");
const governance = require("../../services/addons/governance");
const native = require("../../services/addons/native");
const example = require("../../services/addons/example");
const runtime = require("../../services/addons/runtime");
const runner = require("../../services/addons/processRunner");
const admin = { role: "admin", id: "a".repeat(24) };
const user = { role: "user", id: "b".repeat(24) };

function policies(t) {
  let rows = [];
  t.mock.method(Policy, "find", () => ({ lean: async () => rows }));
  async function replace(...next) {
    rows = next;
    await limits.refresh();
  }
  t.after(() => replace());
  return replace;
}

test(
  "JSON admission and nested execution see one policy revision, while the next request sees the change",
  { timeout: 10000 },
  async t => {
    const replace = policies(t);
    const manifest = { id: "quota-api", access: "user" };
    await replace(
      { _id: "*", standard: { bodyBytes: 100 }, admin: { bodyBytes: 0 } },
      { _id: manifest.id, standard: { fileMaxItems: 7 } }
    );
    t.mock.method(require("../../services/auth"), "verifyRequest", async () => ({ user }));
    t.mock.method(require("../../services/commerceAccess"), "enforce", async () => {});
    t.mock.method(Addon, "findById", () => ({ lean: async () => ({ _id: manifest.id, manifest, enabled: true }) }));
    const req = Object.assign(Readable.from([Buffer.from("{}")]), {
      path: "/api/addons/quota-api/run",
      headers: { "content-type": "application/json", "content-length": "2", authorization: "Bearer fixture" },
      is: type => type === "application/json"
    });
    const parsed = new Promise((resolve, reject) => {
      require("../../services/addons/bodyParser")(req, { locals: {} }, error => {
        if (error) return reject(error);
        resolve(
          replace({ _id: "*", standard: { bodyBytes: 4 }, admin: { bodyBytes: 50 } }).then(() =>
            limits.withSnapshot(req.user, () => [
              governance.budget(manifest).bodyBytes,
              limits.number(manifest, "fileMaxItems", 2),
              limits.withSnapshot(admin, () => limits.upper(manifest, "bodyBytes", 4)),
              governance.budget(manifest).bodyBytes
            ])
          )
        );
      });
    });
    assert.deepEqual(await parsed, [100, 7, Infinity, 100]);
    assert.equal(req.addonBodyBytes, 2);
    assert.equal(
      limits.withSnapshot(user, () => governance.budget(manifest).bodyBytes),
      4
    );
    assert.equal(limits.number(manifest, "fileMaxItems", 2), 2);
  }
);

test("native SDK pins in-flight quotas but cron and queue timers discard the registering user's policy", async t => {
  const replace = policies(t);
  const id = "quota-native",
    manifest = { id, permissions: ["cron:manage", "jobs:enqueue"] };
  await replace({ _id: id, standard: { uploadBytes: 10 }, admin: { uploadBytes: 0 } });
  const host = native.context({ _id: id, manifest }, path.join(os.tmpdir(), id));
  t.after(() => host.release());
  let tick, drain;
  t.mock.method(global, "setInterval", fn => {
    tick = AsyncLocalStorage.bind(fn);
    return { unref() {} };
  });
  t.mock.method(require("../../services/addonTimer"), "run", async (key, seconds, task) => task());
  t.mock.method(require("../../services/jobQueue"), "enqueue", async () => {
    drain = AsyncLocalStorage.bind(() => host.budget.uploadBytes);
  });
  await limits.withSnapshot(admin, async () => {
    host.services.cron.every(5, () => host.limits.get("uploadBytes", 1));
    await host.services.jobs.enqueue("scheduled", {});
    await replace({ _id: id, standard: { uploadBytes: 20 }, admin: { uploadBytes: 30 } });
    assert.equal(host.budget.uploadBytes, 0);
    assert.equal(host.limits.values(user).uploadBytes, 10);
    assert.equal(host.limits.upper("uploadBytes", 1), Infinity);
    assert.equal(await tick(), 20);
    assert.equal(drain(), 20);
  });
  assert.equal(
    limits.withSnapshot(admin, () => host.budget.uploadBytes),
    30
  );
});

test(
  "native dispatch keeps its snapshot during initialization and counts only executed requests for health",
  { timeout: 15000 },
  async t => {
    const replace = policies(t);
    const id = "url-shortener";
    const manifest = await example.manifest(id);
    const doc = { _id: id, manifest, enabled: true, digest: "c".repeat(64), health: { failureCount: 4 } };
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "quota-dispatch-"));
    const response = () => Object.assign(new EventEmitter(), { set() {}, statusCode: 200 });
    const held = response();
    t.after(async () => {
      held.emit("close");
      await native.unload(id);
      await fs.rm(root, { recursive: true, force: true });
    });
    await fs.writeFile(
      path.join(root, manifest.native.entry),
      `module.exports=host=>{
        const handle=(req,res,next)=>req.accept(host.limits.get("links",0),next);
        return { publicPages:handle, externalApi:handle };
      }`
    );
    const manager = require("../../services/addons/manager");
    t.mock.method(manager, "directory", () => root);
    t.mock.method(manager, "get", async () => doc);
    t.mock.method(Addon, "find", () => ({ lean: async () => [doc] }));
    t.mock.method(require("../../models/AddonLock"), "exists", async () => false);
    const refreshed = { _id: id, standard: { maxConcurrent: 1, links: 30 } };
    t.mock.method(require("../../services/addons/replicas"), "ensure", async () => {
      assert.equal(limits.context.getStore(), undefined);
      await replace(refreshed);
    });
    const healthy = t.mock.method(governance, "markHealthy", async () => {});
    const failed = t.mock.method(governance, "markFailure", async () => ({ quarantined: false }));
    const reject = t.mock.fn(),
      finish = t.mock.fn();
    t.mock.method(require("../../services/addons/performance"), "start", () => ({ rejectCapacity: reject, finish }));
    const dispatch = async (res, accept) => {
      const url = "/share/url/example";
      let error;
      await native.middleware({ path: url, url, method: "GET", user, get() {}, accept }, res, err => {
        error = err;
      });
      return error;
    };
    await replace({ _id: id, standard: { maxConcurrent: 1, links: 10 } });
    let value;
    assert.equal(
      await dispatch(held, n => {
        value = n;
      }),
      undefined
    );
    assert.equal(value, 10);
    assert.equal(governance.isCapacityError(await dispatch(response())), true);
    assert.equal(healthy.mock.callCount(), 0);
    assert.equal(failed.mock.callCount(), 0);
    assert.equal(reject.mock.callCount(), 1);
    held.emit("finish");
    assert.deepEqual(healthy.mock.calls[0].arguments, [id, doc.digest, 4]);
    const busy = await dispatch(response(), (n, next) => {
      value = n;
      next(governance.capacityError());
    });
    assert.equal(value, 30);
    assert.equal(governance.isCapacityError(busy), true);
    assert.equal(healthy.mock.callCount(), 1);
    assert.equal(failed.mock.callCount(), 0);
    assert.equal(reject.mock.callCount(), 2);
    assert.equal(finish.mock.callCount(), 3);
    await dispatch(response(), (n, next) => next(new AppError(429, "errors.rate_limit")));
    assert.equal(healthy.mock.callCount(), 1);
    assert.equal(failed.mock.callCount(), 0);
    assert.equal(reject.mock.callCount(), 2);
    await dispatch(response(), (n, next) => next(new Error("execution error")));
    assert.equal(failed.mock.callCount(), 1);
    assert.equal(failed.mock.calls[0].arguments[3], doc.digest);

    await replace({ _id: id, standard: { links: 40 } });
    t.mock.method(require("../../services/commerceAccess"), "enforce", async () => {});
    const res = response();
    await native.external(
      doc,
      {
        user,
        accept: n => {
          value = n;
          res.emit("finish");
        }
      },
      res,
      assert.fail
    );
    assert.equal(value, 40);
    assert.equal(governance.budget(manifest, user).links, 30);
  }
);

for (const [mode, executor] of [
  ["worker", runtime],
  ["process", runner]
]) {
  test(
    mode + " SDK and storage RPC retain admitted limits and distinguish capacity from execution errors",
    { timeout: 15000 },
    async t => {
      const replace = policies(t);
      const id = "quota-" + mode;
      const manifest = {
        id,
        entry: "server.js",
        permissions: ["storage:own"],
        ...(mode === "process"
          ? { native: { execution: "process", entry: "server.js", routes: [{ export: "api" }] } }
          : {})
      };
      await replace({ _id: id, standard: { storageBytes: 128, maxConcurrent: 1 } });
      const root = await fs.mkdtemp(path.join(os.tmpdir(), id + "-"));
      t.after(() => fs.rm(root, { recursive: true, force: true }));
      const action = `async (storage,limits)=>{
      await storage.get("key");
      await storage.set("key","value");
      return limits.get("storageBytes",0);
    }`;
      await fs.writeFile(
        path.join(root, "server.js"),
        mode === "process"
          ? "module.exports=host=>({api:()=>(" + action + ")(host.storage,host.limits)})"
          : "exports.handle=(_,api)=>(" + action + ")(api.data,api.limits)"
      );
      const entered = Promise.withResolvers(),
        resume = Promise.withResolvers();
      t.mock.method(AddonData, "findById", () => ({
        lean: async () => {
          entered.resolve();
          await resume.promise;
          return null;
        }
      }));
      const write = t.mock.method(AddonData, "create", async () => {});
      const run = () => executor.run(root, manifest, { user });
      const admitted = run();
      try {
        await Promise.race([entered.promise, admitted]);
        await assert.rejects(run(), error => error.statusCode === 429 && governance.isCapacityError(error));
        assert.equal(governance.isCapacityError(new AppError(429, "addons.busy")), false);
        await replace({ _id: id, standard: { storageBytes: 1 } });
      } finally {
        resume.resolve();
      }
      assert.equal(await admitted, 128);
      assert.equal(write.mock.callCount(), 1);
      await assert.rejects(run(), error => !governance.isCapacityError(error));
      assert.equal(write.mock.callCount(), 1);
    }
  );
}

test(
  "a process rejecting work before startup is distinct from a running process failing its budget",
  { timeout: 10000 },
  async t => {
    const id = "process-probe",
      doc = {
        _id: id,
        digest: "d".repeat(64),
        enabled: true,
        manifest: await example.manifest(id)
      };
    t.after(() => native.unload(id));
    t.mock.method(require("../../services/auth"), "verifyRequest", async () => ({ user: admin }));
    t.mock.method(require("../../services/commerceAccess"), "enforce", async () => {});
    t.mock.method(require("../../services/addons/manager"), "get", async () => doc);
    t.mock.method(Addon, "find", () => ({ lean: async () => [doc] }));
    t.mock.method(require("../../models/AddonLock"), "exists", async () => false);
    t.mock.method(require("../../services/addons/replicas"), "ensure", async () => {});
    const healthy = t.mock.method(governance, "markHealthy", async () => {});
    const failed = t.mock.method(governance, "markFailure", async () => ({ quarantined: false }));
    let failure;
    t.mock.method(runner, "run", async (directory, manifest, request, { phase }) => {
      if (!phase) throw failure;
      return true;
    });
    const request = error =>
      new Promise(resolve => {
        failure = error;
        const url = "/api/addons/" + id;
        const req = { path: url, url, method: "POST", headers: { authorization: "Bearer fixture" }, get() {} };
        const res = Object.assign(new EventEmitter(), { locals: {}, set() {}, statusCode: 200 });
        native.middleware(req, res, resolve);
      });
    const busy = governance.capacityError(),
      budget = new AppError(429, "addons.budget_exceeded");
    assert.equal(await request(busy), busy);
    assert.equal(await request(budget), budget);
    assert.equal(healthy.mock.callCount(), 0);
    assert.equal(failed.mock.callCount(), 1);
    assert.deepEqual(failed.mock.calls[0].arguments, [id, budget, "native", doc.digest]);
  }
);
