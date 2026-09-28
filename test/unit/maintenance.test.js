const test = require("node:test");
const assert = require("node:assert/strict");

function load(configs) {
  globalThis.configs = Object.freeze({ ...configs });
  delete require.cache[require.resolve("../../services/maintenancePolicy")];
  delete require.cache[require.resolve("../../middleware/maintenance")];
  return require("../../middleware/maintenance");
}

function response() {
  return {
    headers: {},
    cookies: [],
    statusCode: null,
    error: null,
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
    cookie(name, value, options) {
      this.cookies.push({ name, value, options });
      return this;
    },
    clearCookie(name, options) {
      this.cookies.push({ name, value: null, options });
      return this;
    },
    apiError(code, key) {
      this.statusCode = code;
      this.error = key;
      return this;
    }
  };
}

function request(path, extras = {}) {
  return {
    path,
    method: "GET",
    query: {},
    cookies: {},
    accepts: () => "json",
    get: () => "",
    t: x => x,
    ...extras
  };
}

test("maintenance disabled passes through", () => {
  const mw = load({ maintenance: false });
  let called = false;
  mw(request("/api/demo", { method: "POST" }), response(), () => {
    called = true;
  });
  assert.equal(called, true);
});

test("maintenance blocks API with 503 and retry-after", () => {
  const mw = load({ maintenance: true, maintenance_retry_after: 120 });
  const res = response();
  mw(request("/api/demo", { method: "POST" }), res, () => {});
  assert.equal(res.statusCode, 503);
  assert.equal(res.error, "maintenance.message");
  assert.equal(res.headers["Retry-After"], "120");
});

test("maintenance only bypasses health and authenticated admins globally", () => {
  const mw = load({ maintenance: true });
  for (const req of [
    request("/api/system/health"),
    request("/api/system/ready"),
    request("/anything", { user: { role: "admin" } }),
    request("/api/admin/users", { user: { role: "admin" } })
  ]) {
    let called = false;
    mw(req, response(), () => {
      called = true;
    });
    assert.equal(called, true);
  }

  const blocked = response();
  mw(request("/api/admin/users"), blocked, () => {});
  assert.equal(blocked.statusCode, 503);
});

test("admin=1 opens a short maintenance authentication lane but not the site", () => {
  const mw = load({ maintenance: true });
  const res = response();
  let loginCalled = false;
  mw(request("/login", { query: { admin: "1" } }), res, () => {
    loginCalled = true;
  });
  assert.equal(loginCalled, true);
  assert.equal(res.cookies[0].name, "maintenance_admin");
  assert.equal(res.cookies[0].options.httpOnly, true);

  for (const path of [
    "/auth/login",
    "/auth/forgot-password",
    "/auth/reset-password",
    "/api/auth/login",
    "/api/auth/login/2fa",
    "/api/auth/password/forgot",
    "/api/auth/password/reset"
  ]) {
    let called = false;
    mw(
      request(path, { method: path.startsWith("/api/") ? "POST" : "GET", cookies: { maintenance_admin: "1" } }),
      response(),
      () => {
        called = true;
      }
    );
    assert.equal(called, true, path);
  }

  const blocked = response();
  mw(request("/", { cookies: { maintenance_admin: "1" } }), blocked, () => {});
  assert.equal(blocked.statusCode, 503);
});

test.after(() => {
  delete globalThis.configs;
});
