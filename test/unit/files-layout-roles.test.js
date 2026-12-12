const test = require("node:test");
const assert = require("node:assert/strict");
const files = require("../helpers/addon-source").service("file-manager", "files");
const layout = require("../../services/siteLayout");
const manager = require("../../services/addons/manager");
const pkg = require("../../services/addons/package");

test("addon access enforces role hierarchy and cannot lower manifest minimum", () => {
  for (const [configured, expected] of [
    ["user", [true, true, true]],
    ["moderator", [false, true, true]],
    ["admin", [false, false, true]]
  ]) {
    const doc = { enabled: true, manifest: { access: "user" }, access: configured };
    assert.deepEqual(
      ["user", "moderator", "admin"].map(role => manager.allowed(doc, { role })),
      expected
    );
    assert.equal(manager.allowed(doc, null), false);
    assert.equal(manager.allowed(doc, { role: "owner" }), false);
    assert.equal(manager.allowed({ ...doc, enabled: false }, { role: "admin" }), false);
  }
  assert.equal(
    manager.allowed({ enabled: true, manifest: { access: "admin" }, access: "user" }, { role: "moderator" }),
    false
  );
  assert.equal(manager.allowed({ enabled: true, manifest: { access: "user" } }, { role: "user" }), true);
});
test("file names and logical folder paths reject traversal and invalid boundaries", () => {
  for (const value of ["", "..", ".", "../etc", "a/b", "a\\b", "a\n.txt", "x".repeat(181)])
    assert.throws(() => files.name(value));
  for (const value of ["a//b", "/root", "a/../b", "a/".repeat(10), "a".repeat(501)])
    assert.throws(() => files.folder(value));
  assert.equal(files.folder("Hình ảnh/2026"), "Hình ảnh/2026");
  assert.equal(files.name(" báo cáo.pdf "), "báo cáo.pdf");
});
test("layout sanitizer preserves safe formatting and removes executable content", () => {
  const clean = layout.cleanHtml(
    '<h1 class="text-gray-900" onclick="alert(1)">Hi</h1><script>alert(1)</script><iframe src="/"></iframe><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">bad</a><form action="/api/admin"><input name="x"></form><div id="admin" data-admin-root style="position:fixed;color:#123456;background-image:url(https://bad.invalid)">safe</div>'
  );
  assert.match(clean, /class="text-gray-900"/);
  assert.match(clean, /color:#123456/);
  assert.doesNotMatch(
    clean,
    /script|iframe|onclick|onerror|javascript:|<form|<input|position|background-image|id="admin"|data-admin/
  );
  assert.throws(() => layout.cleanHtml("<%= process.env.JWT_SECRET %>"));
  assert.throws(() => layout.cleanHtml("x".repeat(16 * 1024 * 1024 + 1)), {
    statusCode: 413,
    i18nKey: "layout.fragment_too_large"
  });
  assert.throws(() => layout.normalize({ ...layout.defaults(), unexpected: {} }));
});
test("layout placeholder values are escaped and sanitized in attribute context", () => {
  const previous = globalThis.configs;
  try {
    globalThis.configs = { app_name: "javascript:alert(1)", siteDescription: "<img onerror=alert(1) src=x>" };
    const result = layout.resolve({
      homepage: { enabled: true, html: '<a href="{{siteName}}">{{siteDescription}}</a>' }
    });
    assert.doesNotMatch(result.homepage, /href="javascript|<img/);
    assert.match(result.homepage, /&lt;img/);
    assert.equal(result.header, null);
  } finally {
    globalThis.configs = previous;
  }
});
test("file manager package is installable and declares sharing and orphan cleanup", async () => {
  const parsed = await pkg.inspect(await require("../../services/addons/example")("file-manager"));
  assert.equal(parsed.manifest.id, "file-manager");
  assert.equal(parsed.manifest.version, "1.4.2");
  assert.deepEqual(parsed.manifest.permissions, ["public:share", "cron:manage"]);
  assert.equal(typeof require("../../examples/addons/file-manager/server").handle, "function");
});

test("file manager public share helpers normalize slugs and keep tiny reference data", () => {
  const shares = require("../../services/addons/publicShares");
  assert.equal(shares.normalizeSlug("Tài Liệu Quán"), "tai-lieu-quan");
  assert.equal(shares.slug("tai-lieu-quan"), true);
  assert.deepEqual(shares.cleanData({ kind: "file", itemId: "0123456789abcdef01234567" }), {
    kind: "file",
    itemId: "0123456789abcdef01234567"
  });
  assert.deepEqual(shares.cleanData({ kind: "folder", itemId: "abcdef0123456789abcdef01" }), {
    kind: "folder",
    itemId: "abcdef0123456789abcdef01"
  });
});
