const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const layout = require("../../services/siteLayout");
const permissions = require("../../services/adminPermissions");
const scopes = require("../../services/apiScopes");
const offsite = require("../../services/backupOffsite");

test("full HTML preserves arbitrary client markup and large drafts while safe mode still strips execution", () => {
  const html =
    '<svg viewBox="0 0 24 24"><path d="M0 0"/></svg><form action="/"><input name="query"></form><iframe src="https://example.invalid"></iframe><script>window.demo=true</script><div class="my-custom-grid" onclick="demo()" style="width:calc(100% - 2px)">custom</div>';
  const draft = layout.normalize({
    ...layout.defaults(),
    homepage: { enabled: true, mode: "full", html: html + "x".repeat(70000) },
    pages: [{ slug: "demo", title: "Demo", enabled: true, mode: "full", html, visibility: "authenticated" }]
  });
  assert.equal(draft.homepage.html, html + "x".repeat(70000));
  assert.equal(draft.pages[0].html, html);
  assert.equal(draft.pages[0].visibility, "authenticated");
  assert.doesNotMatch(layout.section({ enabled: true, html }).html, /<script|<iframe|onclick|<form/);
  assert.throws(() => layout.normalize({ ...draft, navigation: [{ label: "Bad", href: "javascript:alert(1)" }] }));
  assert.throws(() => layout.normalize({ ...draft, design: { csp: { script: ["https:; form-action *"] } } }));
});

test("administration grants cannot escalate from layout editing to code or account management", () => {
  const designer = { role: "moderator", permissions: { admin: ["layout.write", "audit.read"] } };
  assert.equal(permissions.can(designer, "layout.read"), true);
  assert.equal(permissions.can(designer, "layout.code"), false);
  assert.equal(permissions.can(designer, "users.write"), false);
  assert.equal(permissions.can(designer, "audit.read"), true);
  assert.equal(permissions.can({ role: "user", permissions: { admin: ["*"] } }, "system.write"), false);
  for (const grant of permissions.GRANTS) assert.equal(permissions.can({ role: "admin" }, grant), true);
  assert.throws(() => permissions.normalize(["permissions.assign"]));
  assert.equal(scopes.allowed(designer, ["users.read"]), false);
  assert.equal(scopes.allowed(designer, ["profile.read", "profile.write"]), true);
});

test("offsite backup streaming encryption authenticates content and refuses modified ciphertext", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "backup-encryption-"));
  const previous = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = "ab".repeat(32);
  try {
    const source = path.join(dir, "source"),
      encrypted = path.join(dir, "encrypted"),
      output = path.join(dir, "output");
    const bytes = Buffer.from(Array.from({ length: 200000 }, (_, i) => i % 256));
    await fs.writeFile(source, bytes);
    await offsite.encrypt(source, encrypted);
    assert.notDeepEqual(await fs.readFile(encrypted), bytes);
    await offsite.decrypt(encrypted, output);
    assert.deepEqual(await fs.readFile(output), bytes);
    await fs.rm(output);
    const bad = await fs.readFile(encrypted);
    bad[50] ^= 1;
    await fs.writeFile(encrypted, bad);
    await assert.rejects(offsite.decrypt(encrypted, output));
    await assert.rejects(fs.access(output));
  } finally {
    if (previous === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
