"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  vm = require("node:vm"),
  fs = require("node:fs");
const source = fs.readFileSync(require.resolve("../../public/js/scripts.js"), "utf8");
const hooks = source.slice(source.indexOf("  const addonMounts ="), source.indexOf("  function unmountPage("));
function fixture() {
  const resources = new Set(),
    page = new Set(),
    timers = new Map();
  const mount = {
    replaceChildren() {
      this.empty = true;
    }
  };
  const root = { isConnected: true, querySelector: () => mount };
  const window = {
    addEventListener(event, fn) {
      if (event !== "pageshow") resources.add(fn);
    },
    removeEventListener(event, fn) {
      resources.delete(fn);
    },
    App: {
      socket: {
        on(event, fn) {
          resources.add(fn);
        },
        off(event, fn) {
          resources.delete(fn);
        }
      }
    }
  };
  let resolve, receivedOptions;
  const pending = new Promise(done => {
    resolve = done;
  });
  const sandbox = {
    window,
    root,
    mount,
    resources,
    page,
    AbortController,
    AbortSignal,
    DOMException,
    console,
    addonRoot: () => root,
    addonT: (_, key) => key,
    navigate: url => url,
    request: (_, options) => {
      receivedOptions = options;
      return pending;
    },
    onPageCleanup: fn => {
      page.add(fn);
      return () => page.delete(fn);
    },
    setInterval: fn => {
      timers.set(fn, fn);
      return fn;
    },
    clearInterval: fn => timers.delete(fn)
  };
  vm.createContext(sandbox);
  vm.runInContext(hooks + "; this.mountAddon = mountAddon;", sandbox);
  return { ...sandbox, timers, resolve, options: () => receivedOptions };
}
test("N6 mount is idempotent and releases only owned events/socket/timer/DOM", () => {
  const f = fixture();
  let cleanups = 0,
    callbacks = 0;
  const shared = () => {};
  f.resources.add(shared);
  const ctx = f.mountAddon("sample", ctx => {
    ctx.listen(f.window, "probe", () => callbacks++);
    ctx.onSocket("probe", () => callbacks++);
    ctx.interval(() => callbacks++, 50);
    ctx.onCleanup(() => cleanups++);
  });
  assert.equal(
    f.mountAddon("sample", () => assert.fail("duplicate")),
    ctx
  );
  assert.equal(f.page.size, 1);
  const queued = [...f.resources].filter(fn => fn !== shared),
    timer = [...f.timers.values()][0];
  ctx.dispose();
  ctx.dispose();
  queued.forEach(fn => fn());
  timer();
  assert.equal(cleanups, 1);
  assert.equal(callbacks, 0);
  assert.deepEqual([...f.resources], [shared]);
  assert.equal(f.timers.size, 0);
  assert.equal(f.page.size, 0);
  assert.equal(f.mount.empty, true);
  assert.equal(ctx.signal.aborted, true);
});
test("N6 late reads abort and cannot update an unmounted addon; POST is not auto-aborted", async () => {
  for (const method of ["GET", "POST"]) {
    const f = fixture(),
      ctx = f.mountAddon("sample", () => {});
    const request = ctx.request("/api/addons/sample/run", { method });
    ctx.dispose();
    assert.equal(await ctx.navigate("/addons/manage"), false);
    assert.equal(f.options().signal?.aborted, method === "GET" ? true : undefined);
    f.resolve({ data: "late" });
    await assert.rejects(request, { name: "AbortError" });
  }
});
test("N6 async cleanup arriving after disposal runs once; failed mounts release resources", async () => {
  const f = fixture();
  let done,
    cleaned = 0;
  const ctx = f.mountAddon("sample", async ctx => {
    ctx.interval(() => {}, 50);
    await new Promise(r => {
      done = r;
    });
    return () => cleaned++;
  });
  ctx.dispose();
  done();
  await new Promise(r => setImmediate(r));
  assert.equal(cleaned, 1);
  assert.equal(f.timers.size, 0);
  const g = fixture();
  assert.throws(
    () =>
      g.mountAddon("sample", ctx => {
        ctx.interval(() => {}, 50);
        throw Error("bad");
      }),
    /bad/
  );
  assert.equal(g.timers.size, 0);
  assert.equal(g.page.size, 0);
});
test("N6 route metadata derives minimum permission; native prefixes never promise fragment compatibility", () => {
  const navigation = require("../../services/addons/navigation");
  const doc = {
    _id: "sample",
    digest: "revision",
    access: "admin",
    manifest: {
      access: "user",
      native: {
        routes: [
          { prefix: "/share/sample", public: true },
          { prefix: "/api/addons/sample", public: false }
        ]
      }
    }
  };
  const result = navigation(doc);
  assert.equal(result.routes[0].permission.minimumRole, "admin");
  assert.equal(result.routes[0].scope, "appearance");
  assert.equal(result.routes[1].auth, false);
  assert.equal(result.routes[1].fragment, "response");
  assert.equal(result.routes[2].auth, true);
  assert.equal(result.routes[2].permission.minimumRole, "admin");
});
