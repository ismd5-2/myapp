"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ObjectId } = require("bson");
const policy = require("../../services/adminEditorPolicy");
const documents = require("../../services/databaseDocuments");

test("full Admin editor policy is isolated from delegated and concurrent requests", async () => {
  const ready = Promise.withResolvers();
  const requests = ["admin", "user"].map(role =>
    policy.run({ role }, async () => {
      await ready.promise;
      return policy.cap(65536);
    })
  );
  ready.resolve();
  const results = await Promise.all(requests);
  assert.deepEqual(results, [Infinity, 65536]);
  assert.equal(policy.unlimited(), false);
});

test("Admin can edit protected collections and large documents without preview truncation", () => {
  const doc = {
    _id: new ObjectId(),
    text: "x".repeat(160000),
    rows: Array.from({ length: 151 }, (_, i) => i),
    token: "private-fixture"
  };
  policy.run({ role: "admin" }, () => {
    assert.equal(documents.safeCollection("wallettransactions", true), "wallettransactions");
    assert.equal(documents.safeCollection("users", true), "users");
    assert.equal(
      documents.patchBody({ set: { passwordHash: "replacement-fixture", text: doc.text } }).set.text,
      doc.text
    );
    const row = documents.row(doc, "wallettransactions");
    assert.equal(row.editable, true);
    assert.equal(row.readOnlyReason, null);
    assert.equal(row.document.text, doc.text);
    assert.equal(row.document.rows.length, 151);
    assert.equal(row.document.token, "[REDACTED]");
    assert.throws(() => documents.patchBody({ set: { _id: "different" } }));
    assert.throws(() => documents.safeCollection("system.users", true));
  });
  assert.throws(() => documents.safeCollection("wallettransactions", true));
  assert.throws(() => documents.patchBody({ set: { passwordHash: "replacement-fixture" } }));
  assert.equal(documents.row(doc, "wallettransactions").readOnlyReason, "protected");
  assert.equal(documents.row(doc, "custom_records").readOnlyReason, "size");
});

test("Admin source workspace saves and reads files above the former two MiB limit", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "admin-editor-policy-"));
  const editor = require("../../services/codeEditor").createService(directory);
  const owner = String(new ObjectId());
  const source = "// " + "x".repeat(3 * 1024 * 1024);
  try {
    await policy.run({ role: "admin" }, async () => {
      await editor.create(owner, { path: "large.js" });
      const original = await editor.read(owner, "large.js");
      await editor.save(owner, { path: "large.js", revision: original.revision, content: source });
      assert.equal((await editor.read(owner, "large.js")).content, source);
    });
    await assert.rejects(editor.read(owner, "large.js"), error => error.statusCode === 413);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("Studio accepts larger HTML while delegated SEO and email validators retain their caps", async () => {
  const layout = require("../../services/siteLayout");
  const seo = require("../../services/seoValidation");
  const email = require("../../services/emailTemplates");
  const html = "<p>" + "a".repeat(100000) + "</p>";
  assert.equal(layout.cleanHtml(html), html);
  assert.throws(() => seo.schema({ "@type": "Thing", description: "a".repeat(20000) }));
  assert.throws(() => email.validate("welcome", { subject: "Welcome", body: "a".repeat(15000) }));
  await policy.run({ role: "admin" }, async () => {
    assert.equal(layout.cleanHtml(html), html);
    assert.equal(seo.schema({ "@type": "Thing", description: "a".repeat(20000) }).description.length, 20000);
    assert.equal(email.validate("welcome", { subject: "Welcome", body: "a".repeat(15000) }).body.length, 15000);
    assert.throws(() => layout.cleanHtml("<%= process.env %>"));
    assert.throws(() => seo.url("javascript:alert(1)"));
  });
});
