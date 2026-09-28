const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function worker(network) {
  const handlers = {},
    stored = new Map(),
    deleted = [];
  const cache = {
    put: async (key, response) => stored.set(key, response),
    match: async key => stored.get(key)
  };
  const context = {
    self: {
      location: { origin: "https://example.com" },
      clients: { claim: async () => {} },
      addEventListener: (name, handler) => {
        handlers[name] = handler;
      }
    },
    caches: {
      open: async () => cache,
      keys: async () => ["app-offline-v0", "app-offline-v1", "other-app-cache"],
      delete: async key => {
        deleted.push(key);
      }
    },
    fetch: network,
    URL,
    Response
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../public/sw.js"), "utf8"), context);
  return { handlers, stored, deleted };
}
async function lifecycle(handler) {
  let work;
  handler({
    waitUntil: promise => {
      work = promise;
    }
  });
  await work;
}
test("worker stores only offline shell and preserves network responses", async () => {
  const seen = [];
  const w = worker(async (request, options) => {
    seen.push({ request, options });
    return new Response(request === "/pwa/offline.html" ? "offline" : "private account", {
      headers: { "Content-Type": "text/html" }
    });
  });
  await lifecycle(w.handlers.install);
  assert.deepEqual([...w.stored.keys()], ["/pwa/offline.html"]);
  assert.equal(seen[0].options.credentials, "omit");
  let response;
  w.handlers.fetch({
    request: { method: "GET", mode: "navigate", url: "https://example.com/admin" },
    respondWith: promise => {
      response = promise;
    }
  });
  assert.equal(await (await response).text(), "private account");
  assert.deepEqual([...w.stored.keys()], ["/pwa/offline.html"]);
  await lifecycle(w.handlers.activate);
  assert.deepEqual(w.deleted, ["app-offline-v0"]);
});
test("offline navigation gets only generic fallback; API and POST are not intercepted", async () => {
  const w = worker(async () => {
    throw new Error("network unavailable");
  });
  w.stored.set("/pwa/offline.html", new Response("offline"));
  let response;
  w.handlers.fetch({
    request: { method: "GET", mode: "navigate", url: "https://example.com/account?token=secret" },
    respondWith: promise => {
      response = promise;
    }
  });
  assert.equal(await (await response).text(), "offline");
  for (const request of [
    { method: "GET", mode: "cors", url: "https://example.com/api/auth/me" },
    { method: "POST", mode: "navigate", url: "https://example.com/auth/login" },
    { method: "GET", mode: "navigate", url: "https://other.example.com/" }
  ])
    w.handlers.fetch({ request, respondWith: () => assert.fail("Must not intercept this request") });
});
