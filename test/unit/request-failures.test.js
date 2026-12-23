"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const failure = require("../../services/requestFailure");
const i18n = require("../../services/i18n");
const handler = require("../../middleware/errorHandler");
const AppError = require("../../services/appError");

function api(error, admin, lang = "vi") {
  const req = { id: "req-42", path: "/api/example", t: i18n.translator(lang), lang, log: { error() {}, warn() {} } };
  const res = {
    locals: { adminErrorDetails: admin },
    apiError(status, key, vars, code) {
      const info = failure.describe(req, res, status, key, vars, code);
      return { status: false, code: status, messageKey: info.key, message: info.message, ...info.details };
    }
  };
  return handler(error, req, res);
}

function client(lang, onLine = true) {
  const source = fs.readFileSync(require.resolve("../../public/js/scripts.js"), "utf8");
  return vm.runInNewContext(
    source.slice(source.indexOf("  function failureText"), source.indexOf("  const skeletonTimers")) +
      "\n({ parse, connectionError })",
    { App: { t: i18n.translator(lang) }, window: { navigator: { onLine } } }
  );
}

test("classify known failures without reflecting provider messages, secrets, paths or nested exceptions", async () => {
  for (const lang of ["vi", "en"]) {
    for (const [code, key] of [
      ["ENOTFOUND", "dns"],
      ["ECONNRESET", "reset"],
      ["ENOSPC", "disk"],
      ["CERT_HAS_EXPIRED", "tls"],
      ["ETIMEDOUT", "timeout"]
    ]) {
      const cause = Object.assign(new Error("/private/path?token=secret"), { code });
      const error = new TypeError("fetch failed", { cause });
      const admin = await api(error, true, lang);
      assert.equal(admin.messageKey, "request_failure." + key);
      assert.equal(admin.errorCode, code);
      assert.equal(admin.requestId, "req-42");
      assert.doesNotMatch(JSON.stringify(admin), /secret|private|fetch failed/);
      const guest = await api(error, false, lang);
      assert.equal(guest.errorCode, undefined);
      assert.equal(guest.requestId, undefined);
      assert.doesNotMatch(JSON.stringify(guest), /secret|private|fetch failed|request_failure\./);
      const response = Response.json(admin, { status: 500 });
      await assert.rejects(client(lang).parse(response), e =>
        e.message.includes(admin.message + " · HTTP 500 · " + code)
      );
    }
    const hidden = new AppError(500, "errors.external_service", { detail: "secret" }, { expose: false });
    hidden.diagnosticCode = "PRIVATE_CODE";
    const result = await api(hidden, true, lang);
    assert.equal(result.messageKey, "errors.admin_request_failed");
    assert.doesNotMatch(JSON.stringify(result), /secret|PRIVATE_CODE/);
    const cycle = new Error("secret");
    cycle.cause = cycle;
    assert.equal((await api(cycle, true, lang)).messageKey, "errors.admin_request_failed");
    for (const name of ["ValidationError", "CastError"]) {
      const bad = await api({ name }, false, lang);
      assert.equal(bad.code, 400);
      assert.equal(bad.messageKey, name === "CastError" ? "errors.invalid_id" : "errors.validation");
    }
  }
});

test("proxy errors, missing translations and network faults remain distinguishable in the browser", async () => {
  for (const lang of ["vi", "en"]) {
    const t = i18n.translator(lang);
    const { parse, connectionError } = client(lang);
    for (const [status, key] of [
      [502, "gateway"],
      [503, "unavailable"],
      [504, "gateway_timeout"],
      [500, "server"]
    ]) {
      for (const res of [
        new Response("<b>secret</b>", { status }),
        new Response("bad-json", { status, headers: { "content-type": "application/json" } }),
        Response.json({ message: "secret" }, { status, headers: { "x-request-id": "abc" } })
      ]) {
        await assert.rejects(parse(res), e => {
          assert.ok(e.message.includes(t("request_failure." + key)));
          assert.ok(e.message.includes("HTTP " + status));
          if (res.headers.has("x-request-id")) assert.ok(e.message.includes("abc"));
          assert.doesNotMatch(e.message, /secret|request_failure\.|errors\./);
          return true;
        });
      }
    }
    const maintenance = await api(new AppError(503, "maintenance.message"), false, lang);
    const reply = Response.json(maintenance, { status: 503, headers: { "retry-after": "12" } });
    await assert.rejects(
      parse(reply),
      e => e.retryAfterMs === 12000 && e.message.includes(t("request_failure.maintenance"))
    );
    const drain = Response.json({ error: { code: "node_draining" } }, { status: 503 });
    await assert.rejects(parse(drain), e => e.message.includes(t("request_failure.draining")));
    assert.equal(connectionError(new TypeError()).message, t("request_failure.network"));
    assert.equal(client(lang, false).connectionError(new TypeError()).message, t("request_failure.offline"));
    assert.equal(connectionError({ name: "TimeoutError" }).message, t("request_failure.timeout"));
    const abort = new DOMException("Cancelled", "AbortError");
    assert.equal(connectionError(abort), abort);
    await assert.rejects(parse(Response.json({ message: "Denied" }, { status: 403 })), { message: "Denied" });
    assert.equal((await parse(Response.json({ data: "ok" }))).data, "ok");
  }
});

test("Google OAuth invalid_client has a localized diagnosis while invalid_grant remains a successful probe", async t => {
  const smoke = require("../../services/releaseSmoke");
  const records = [];
  t.mock.method(require("../../models/ProviderSmoke"), "create", async row => {
    records.push(row);
    return row;
  });
  const old = globalThis.configs;
  t.after(() => {
    globalThis.configs = old;
  });
  globalThis.configs = {
    site_url: "https://example.test",
    login_google_enabled: true,
    login_google_client_id: "fixture-id",
    login_google_client_secret: "fixture-secret"
  };
  let code = "invalid_client";
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: code }, { status: 400 }));
  const error = await smoke.run("google_oauth").catch(e => e);
  assert.equal(records[0].error.code, "invalid_client");
  assert.equal((await api(error, true)).errorCode, "GOOGLE_OAUTH_INVALID_CLIENT");
  assert.match((await api(error, true)).message, /invalid_client/);
  assert.doesNotMatch(JSON.stringify(await api(error, false)), /invalid_client|fixture|GOOGLE/);
  code = "invalid_grant";
  assert.equal((await smoke.run("google_oauth")).status, "pass");
});
