const assert = require("node:assert/strict"),
  express = require("express"),
  fs = require("fs"),
  ejs = require("ejs");
globalThis.configs = { setup_completed: true, analytics_enabled: false, app_name: "QuangIT", site_url: "" };
const layout = require("../../services/siteLayout");
layout.published = async () => ({});
const app = express();
app.use(require("../../middleware/securityHeaders"));
app.use(require("../../middleware/i18n"));
app.use(require("../../middleware/response"));
app.use((req, res, next) => {
  req.csrfToken = () => "n1-fixture";
  if (req.headers["x-n1-user"])
    req.user = {
      _id: "a".repeat(24),
      name: "N1 Fixture",
      email: "n1@example.invalid",
      role: req.headers["x-n1-user"],
      permissions: { admin: [] },
      createdAt: new Date(0)
    };
  next();
});
app.use(require("../../routers/pages"));
app.use(require("../../middleware/errorHandler"));
(async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const base = "http://127.0.0.1:" + server.address().port;
  let count = 0;
  try {
    for (const lang of ["vi", "en"])
      for (const role of ["admin", "user", "guest"])
        for (const p of [
          "/app",
          "/wallet",
          "/wallet/deposits",
          "/shop",
          "/affiliate",
          "/profile",
          "/admin",
          "/auth/login",
          "/settings",
          "/login",
          "/"
        ])
          for (const ajax of [false, true]) {
            const h = { "accept-language": lang };
            if (role !== "guest") h["x-n1-user"] = role;
            if (ajax) h["X-Requested-Page"] = "ajax";
            const res = await fetch(base + p, { headers: h, redirect: "manual" }),
              html = await res.text();
            const scope = res.headers.get("x-app-csp-scope");
            if (res.status >= 500) throw new Error(p + " " + res.status + " " + html.slice(0, 200));
            if (["/app", "/wallet", "/wallet/deposits", "/shop", "/affiliate", "/profile", "/admin"].includes(p)) {
              if (role === "guest") assert.equal(res.status, ajax ? 401 : 302);
              else if (p === "/admin" && role === "user") assert.equal(res.status, 403);
              else {
                assert.equal(res.status, 200);
                assert.equal(/^\s*<!doctype/i.test(html), !ajax);
                assert.equal(Boolean(res.headers.get("x-app-page-title")), ajax);
                assert.equal(scope, p === "/profile" ? "profile" : "protected");
              }
            }
            console.log(
              JSON.stringify({
                lang,
                role,
                path: p,
                ajax,
                status: res.status,
                scope,
                type: res.headers.get("content-type"),
                document: /^\s*<!doctype/i.test(html),
                titleHeader: !!res.headers.get("x-app-page-title"),
                redirect: res.headers.get("location") || null
              })
            );
            count++;
          }
    const v = require("../../examples/addons/personal-profile/services/validation"),
      data = {
        profile: v.defaults({ name: "N1 Fixture" }),
        lang: "vi",
        preview: false,
        user: null,
        embed: v.embed,
        systemData: { dynamicConfig: { site_theme: "light" } }
      };
    const standalone = await ejs.renderFile("examples/addons/personal-profile/views/public.ejs", data);
    assert.ok(!standalone.includes("/js/scripts.js"));
    assert.ok(!standalone.includes('id="kt_app_content_container"'));
    assert.match(standalone, /<!doctype html>/i);
    console.log(
      JSON.stringify({
        status: "PASS",
        httpCases: count,
        standalone: "actual EJS, no App navigator/container",
        authentication: "fixture req.user; no real login/session/database certification"
      })
    );
  } finally {
    server.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
