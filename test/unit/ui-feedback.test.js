const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "public/js/ui-feedback.js"), "utf8");

function setup(fire, target = null) {
  const body = {};
  const window = { App: { ...require("../helpers/frontend-i18n").frontendApp }, Swal: { fire } };
  vm.runInNewContext(source, {
    window,
    App: window.App,
    document: { documentElement: { lang: "vi" }, body, querySelector: () => target },
    setTimeout,
    clearTimeout
  });
  return window.App;
}

test("SweetAlert confirmation gates actions; cancellation and dismissal stay false", async () => {
  let options;
  const app = setup(async value => {
    options = value;
    return { isConfirmed: false, dismiss: "cancel" };
  });
  let writes = 0;
  if (await app.confirm("Xóa <script>mục</script>?")) writes++;
  assert.equal(writes, 0);
  assert.equal(options.text, "Xóa <script>mục</script>?");
  assert.equal(options.html, undefined);
  assert.equal(options.showCancelButton, true);
  assert.equal(options.focusCancel, true);
  const confirmed = setup(async () => ({ isConfirmed: true }));
  if (await confirmed.confirm("Xóa?")) writes++;
  assert.equal(writes, 1);
});

test("confirmation can wait for the actual popup teardown before continuing", async () => {
  const pending = [];
  const app = setup(options => new Promise(resolve => pending.push({ options, resolve })));
  let completed = false;
  const first = app.confirm("Change security policy?", { waitForClose: true }).then(result => {
    completed = true;
    return result;
  });
  const second = app.confirm("Next action?");
  await new Promise(resolve => setImmediate(resolve));
  pending[0].resolve({ isConfirmed: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(completed, false);
  assert.equal(pending.length, 1);
  pending[0].options.didDestroy();
  assert.equal(await first, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 2);
  pending[1].resolve({ isConfirmed: false });
  assert.equal(await second, false);
});

test("prompt preserves defaults and confirmed empty input; cancel returns null", async () => {
  let options;
  const app = setup(async value => {
    options = value;
    return { isConfirmed: true, value: "" };
  });
  assert.equal(await app.prompt("Tên mới", "Tên cũ"), "");
  assert.equal(options.input, "text");
  assert.equal(options.inputValue, "Tên cũ");
  const cancelled = setup(async () => ({ isConfirmed: false, value: "ignored" }));
  assert.equal(await cancelled.prompt("Tên mới"), null);
});

test("concurrent dialogs are queued and target the active modal", async () => {
  const target = {};
  const pending = [];
  const app = setup(options => new Promise(resolve => pending.push({ options, resolve })), target);
  const first = app.confirm("First"),
    second = app.prompt("Second");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].options.target, target);
  pending[0].resolve({ isConfirmed: false });
  assert.equal(await first, false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 2);
  pending[1].resolve({ isConfirmed: true, value: "B1" });
  assert.equal(await second, "B1");
});

test("runtime and shipped addon sources contain no native JS dialog calls", () => {
  const files = fs
    .readdirSync(path.join(root, "public/js"))
    .filter(name => name.endsWith(".js") && !name.includes("bundle"))
    .map(name => path.join(root, "public/js", name));
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith(".js")) files.push(file);
    }
  }
  walk(path.join(root, "examples/addons"));
  for (const file of files) {
    const code = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(code, /(?<![\w.])(?:window\.)?(?:alert|confirm|prompt)\s*\(/, path.relative(root, file));
    assert.doesNotThrow(() => new Function(code), path.relative(root, file));
  }
});

test("toast lifecycle keeps safe text, pauses timers, dismisses and follows native dialogs", () => {
  class Element {
    constructor() {
      this.children = [];
      this.attributes = {};
      this.listeners = {};
    }
    get childElementCount() {
      return this.children.length;
    }
    get firstElementChild() {
      return this.children[0];
    }
    get isConnected() {
      return this === body || Boolean(this.parentElement?.isConnected);
    }
    append(...items) {
      for (const item of items) {
        item.remove();
        item.parentElement = this;
        this.children.push(item);
      }
    }
    remove() {
      if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(x => x !== this);
      this.parentElement = null;
    }
    setAttribute(key, value) {
      this.attributes[key] = value;
    }
    hasAttribute(key) {
      return Object.hasOwn(this.attributes, key);
    }
    matches() {
      return this.visible === true;
    }
    showPopover() {
      this.visible = true;
    }
    hidePopover() {
      this.visible = false;
    }
    addEventListener(key, callback) {
      this.listeners[key] = callback;
    }
  }
  const body = new Element(),
    timers = new Map();
  let activeDialog = null,
    observerCallback,
    nextTimer = 0;
  const window = { App: { ...require("../helpers/frontend-i18n").frontendApp } };
  vm.runInNewContext(source, {
    window,
    App: window.App,
    document: {
      body,
      documentElement: { lang: "vi" },
      createElement: () => new Element(),
      querySelector: () => activeDialog
    },
    MutationObserver: class {
      constructor(callback) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    },
    setTimeout: (callback, delay) => {
      timers.set(++nextTimer, { callback, delay });
      return nextTimer;
    },
    clearTimeout: id => timers.delete(id)
  });
  const app = window.App;
  const box = app.toast("<img onerror=attack()>", true);
  assert.equal(box.children[0].textContent, "<img onerror=attack()>");
  assert.equal(box.attributes["aria-live"], "assertive");
  assert.equal([...timers.values()][0].delay, 10000);
  box.listeners.mouseenter();
  assert.equal(timers.size, 0);
  box.listeners.mouseleave();
  assert.equal(timers.size, 1);
  activeDialog = new Element();
  body.append(activeDialog);
  observerCallback();
  assert.equal(box.parentElement.parentElement, activeDialog);
  activeDialog.remove();
  activeDialog = null;
  observerCallback();
  assert.equal(box.parentElement.parentElement, body);
  box.children[1].listeners.click();
  assert.equal(box.isConnected, false);
  assert.equal(timers.size, 0);
  const removedAnchor = {};
  const first = app.actionNotice(removedAnchor, "Saved");
  const second = app.actionNotice(removedAnchor, "Failed", true);
  assert.equal(first.isConnected, false);
  assert.equal(second.isConnected, true);
  app.clearActionNotice(removedAnchor);
  assert.equal(second.isConnected, false);
  for (let i = 0; i < 8; i++) app.toast(String(i));
  assert.equal(body.firstElementChild.childElementCount, 5);
});

function updateClient(t, fetch, dataset = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const window = Object.assign(new EventTarget(), { App: { pauseForUpdate: t.mock.fn() }, fetch });
  const document = Object.assign(new EventTarget(), { hidden: false, body: { dataset } });
  vm.runInNewContext(source, { window, App: window.App, document, setTimeout, clearTimeout, fetch, AbortController });
  const socket = new EventEmitter();
  socket.connected = false;
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  return { window, document, socket, tick, app: window.App };
}

test("production status stays on the socket during startup, resume and reconnect", async t => {
  const fetch = t.mock.fn();
  const { window, document, socket, tick, app } = updateClient(t, fetch);
  await tick(60000);
  app.productionUpdate.attach(socket);
  await tick(60000);
  socket.connected = true;
  socket.emit("connect");
  socket.emit("release:update", false);
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  document.dispatchEvent(new Event("visibilitychange"));
  await tick(60000);
  socket.connected = false;
  socket.emit("disconnect");
  await tick(499);
  socket.connected = true;
  socket.emit("connect");
  await tick(60000);
  assert.equal(fetch.mock.callCount(), 0);
});

test("failed Socket.IO connections share one HTTP retry schedule and pause in hidden tabs", async t => {
  const fetch = t.mock.fn(async () => ({ ok: false }));
  const { socket, document, tick, app } = updateClient(t, fetch);
  app.productionUpdate.attach(socket);
  socket.emit("connect_error");
  await tick(500);
  assert.equal(fetch.mock.calls[0].arguments[0], "/api/system/native-status");
  socket.emit("connect_error");
  await tick(14999);
  assert.equal(fetch.mock.callCount(), 1);
  await tick(1);
  await tick(29999);
  assert.equal(fetch.mock.callCount(), 2);
  await tick(1);
  assert.equal(fetch.mock.callCount(), 3);
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await tick(120000);
  assert.equal(fetch.mock.callCount(), 3);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await tick(100);
  assert.equal(fetch.mock.callCount(), 4);
});

test("reconnect cancels pending HTTP and ignores a stale update even after another disconnect", async t => {
  const response = Promise.withResolvers();
  const fetch = t.mock.fn(async () => ({ ok: false }));
  fetch.mock.mockImplementationOnce(() => response.promise);
  const { socket, window, tick, app } = updateClient(t, fetch);
  app.productionUpdate.attach(socket);
  socket.emit("disconnect");
  await tick(500);
  window.dispatchEvent(new Event("online"));
  await tick(100);
  assert.equal(fetch.mock.callCount(), 1);
  const { signal } = fetch.mock.calls[0].arguments[1];
  assert.equal(signal.aborted, false);
  socket.connected = true;
  socket.emit("connect");
  assert.equal(signal.aborted, true);
  socket.emit("release:update", false);
  socket.connected = false;
  socket.emit("disconnect");
  response.resolve({ ok: true, json: async () => ({ data: { productionUpdate: true } }) });
  await tick(0);
  assert.equal(app.pauseForUpdate.mock.callCount(), 0);
  await tick(500);
  assert.equal(fetch.mock.callCount(), 2);
});

test("admin pages ignore update headers, anonymous socket notices and disconnected status checks", async t => {
  const fetch = t.mock.fn();
  const { socket, tick, app } = updateClient(t, fetch, { appFullAdmin: "true" });
  const response = new Response(null, { status: 503, headers: { "X-Production-Update": "1" } });
  assert.equal(app.productionUpdate.observeResponse(response), true);
  app.productionUpdate.attach(socket);
  socket.emit("connect_error");
  await tick(60000);
  socket.emit("release:update", true);
  socket.emit("disconnect");
  await tick(60000);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(app.pauseForUpdate.mock.callCount(), 0);
  assert.equal(app.productionUpdate.active(), false);
});

test("emergency admin login stays exempt from disconnected status requests", async t => {
  const fetch = t.mock.fn();
  const { socket, tick, app } = updateClient(t, fetch);
  app.productionUpdate.attach(socket);
  socket.emit("release:update", false, { adminLogin: true });
  socket.emit("disconnect");
  await tick(60000);
  assert.equal(fetch.mock.callCount(), 0);
});

test("missing Socket.IO script enables the visible tab fallback", async t => {
  const fetch = t.mock.fn(async () => ({ ok: false }));
  const { tick, app } = updateClient(t, fetch);
  app.productionUpdate.attach(null);
  await tick(500);
  assert.equal(fetch.mock.callCount(), 1);
});
