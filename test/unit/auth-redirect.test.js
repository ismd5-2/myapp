const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../public/js/scripts.js"), "utf8");
const start = source.indexOf("function safeAuthRedirect(");
const end = source.indexOf('\ndocument.addEventListener("submit"', start);
assert.ok(start >= 0 && end > start, "auth redirect helper must exist");
const context = vm.createContext({ URL, location: { origin: "https://quangit.pro" } });
vm.runInContext(source.slice(start, end), context);
const redirect = value => context.safeAuthRedirect(value);

test("login and 2FA redirects accept only local absolute paths", () => {
  assert.equal(redirect("/settings?tab=security#codes"), "/settings?tab=security#codes");
  for (const value of [
    "//evil.example",
    "/\\evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "/\nevil",
    "",
    null
  ]) {
    assert.equal(redirect(value), "/", String(value));
  }
  assert.match(source, /location\.href = postLoginRedirect\(result, sessionStorage\.getItem\("auth_2fa_redirect"\)\)/);
  assert.match(
    source,
    /location\.href = postLoginRedirect\(result, new URLSearchParams\(location\.search\)\.get\("redirect"\)\)/
  );
  assert.match(source, /postLoginRedirect[\s\S]*safeAuthRedirect\(fallback\)/);
  assert.match(source, /forcePasswordChange === true[\s\S]*\/profile\?tab=security&forcePassword=1/);
});
