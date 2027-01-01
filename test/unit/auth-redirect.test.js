const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../public/js/auth-forms.js"), "utf8");
const passkeySource = fs.readFileSync(path.join(__dirname, "../../public/js/passkeys.js"), "utf8");
const authRouterSource = fs.readFileSync(path.join(__dirname, "../../routers/auth.js"), "utf8");
const start = source.indexOf("function safeAuthRedirect(");
const end = source.indexOf('\ndocument.addEventListener("submit"', start);
assert.ok(start >= 0 && end > start, "auth redirect helper must exist");
const storage = new Map();
const context = vm.createContext({
  URL,
  URLSearchParams,
  location: { origin: "https://quangit.pro", search: "" },
  sessionStorage: {
    setItem: (key, value) => storage.set(key, value),
    getItem: key => storage.get(key),
    removeItem: key => storage.delete(key)
  }
});
vm.runInContext(source.slice(start, end), context);
const redirect = value => context.safeAuthRedirect(value);
const safeLoginRedirect = require("../../services/loginRedirect");

test("login and 2FA redirects accept only local absolute paths", () => {
  assert.equal(redirect("/settings?tab=security#codes"), "/settings?tab=security#codes");
  for (const value of [
    "//evil.example",
    "/a/..//evil.example",
    "/%2e%2e//evil.example",
    "/auth/login?redirect=/",
    "/login/",
    "/\\evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "/\nevil",
    "",
    null
  ]) {
    assert.equal(redirect(value), "/", String(value));
    assert.equal(safeLoginRedirect(value, "/admin"), "/admin", String(value));
  }
  assert.match(source, /const redirect = sessionStorage\.getItem\("auth_2fa_redirect"\)/);
  assert.match(source, /location\.href = postLoginRedirect\(result, redirect\)/);
  assert.match(source, /postLoginRedirect[\s\S]*safeAuthRedirect\(fallback\)/);
  assert.match(source, /forcePasswordChange === true[\s\S]*\/profile\?tab=security&forcePassword=1/);
});

test("requested destination survives one decode and is distinct from an absent or rejected redirect", () => {
  const target = "/support/tickets?tab=open&next=a%2Fb#list";
  try {
    for (const [query, expected] of [
      ["?redirect=%2Fsupport%2Ftickets", "/support/tickets"],
      ["?redirect=" + encodeURIComponent(target), target],
      ["?redirect=%2F", "/"],
      ["?redirect=%2F%2Fevil.example", null],
      ["", null]
    ]) {
      context.location.search = query;
      const requested = context.requestedLoginRedirect();
      assert.equal(requested, expected);
      assert.equal(safeLoginRedirect(requested, "/admin"), expected ?? "/admin");
    }
  } finally {
    context.location.search = "";
  }
});

test("login approval retains the requested path and still enforces account restrictions", async () => {
  const target = "/support/tickets";
  const user = { emailVerification: { verified: true } };
  context.continueLogin({ data: { redirect: target, requiresLoginApproval: true, challenge: "fixture" } });
  assert.equal(context.location.href, "/auth/login?approval=1");
  context.location.replace = url => {
    context.location.href = url;
  };
  context.App = {
    async request(url, { body }) {
      assert.equal(url, "/api/auth/login/approval");
      assert.equal(body.redirect, target);
      return { data: { user, redirect: "/admin" } };
    }
  };
  await context.completeLoginApproval();
  assert.equal(context.location.href, target);
  assert.equal(storage.has("auth_approval_redirect"), false);
  user.accountControl = { forcePasswordChange: true };
  assert.equal(context.postLoginRedirect({ data: { user } }, target), "/profile?tab=security&forcePassword=1");
  user.emailVerification.verified = false;
  assert.equal(context.postLoginRedirect({ data: { user } }, target), "/auth/verify-email");
});

test("passkey login forwards local redirect and Remember me through the shared auth flow", () => {
  assert.match(passkeySource, /redirect: new URLSearchParams\(location\.search\)\.get\("redirect"\)/);
  assert.match(passkeySource, /sessionStorage\.setItem\("auth_login_remember", remember \? "1" : "0"\)/);
  assert.match(passkeySource, /remember\s*\n\s*}/);
  assert.match(
    authRouterSource,
    /login\/passkey\/verify[\s\S]*redirect: req\.body\?\.redirect[\s\S]*remember: req\.body\?\.remember === true/
  );
});

test("server-provided social redirects stay local and survive a second factor", () => {
  context.continueLogin({ data: { redirect: "//evil.example" } });
  assert.equal(context.location.href, "/");
  context.continueLogin({ data: { redirect: "/profile?tab=activity" } });
  assert.equal(context.location.href, "/profile?tab=activity");
  context.continueLogin({ data: { redirect: "/profile", requiresTwoFactor: true, challenge: "fixture-challenge" } });
  assert.equal(context.location.href, "/auth/login?2fa=1");
  assert.equal(storage.get("auth_2fa_redirect"), "/profile");
});
