"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Template = require("../../models/DocumentTemplate");
const Config = require("../../models/Config");
const audit = require("../../services/audit");
const templates = require("../../services/documentTemplates");

test("email draft trash preserves publication and requires explicit CAS, permissions and confirmation", async t => {
  const admin = { user: { _id: "fixture", role: "admin" } };
  const limited = { user: { _id: "fixture", role: "user", permissions: { admin: ["email.write"] } } };
  const id = "email:welcome";
  let row = null;
  let configWrites = 0;
  const copy = value => structuredClone(value);
  const chain = value => ({
    select: field => {
      assert.equal(field, "revision");
      return chain(value ? { revision: value.revision } : null);
    },
    session: () => chain(value),
    lean: async () => copy(value)
  });
  t.mock.method(Template, "findById", key => chain(row && row._id === key ? row : null));
  t.mock.method(Template, "findOneAndUpdate", (filter, mutation, options) => {
    if ((row && row.revision !== filter.revision) || (!row && !options.upsert)) return chain(null);
    row = { _id: filter._id, ...copy(mutation.$set), revision: filter.revision + 1 };
    return chain(row);
  });
  t.mock.method(Config, "updateOne", async () => {
    configWrites++;
  });
  t.mock.method(audit, "transaction", async (_req, _meta, work) => work({ session: {}, afterCommit: () => {} }));
  const initial = await templates.get(admin, id);
  const saved = await templates.mutate(admin, id, "save", {
    revision: 0,
    draft: { ...initial.draft, subject: "Fixture archived draft" }
  });
  assert.equal(saved.published, null);
  await assert.rejects(() => templates.mutate(limited, id, "archive-draft", { revision: saved.revision }), {
    statusCode: 403
  });
  const archived = await templates.mutate(admin, id, "archive-draft", { revision: saved.revision });
  assert.equal(archived.published, null);
  assert.equal(archived.draft.subject, initial.draft.subject);
  assert.equal(archived.draftArchives.length, 1);
  assert.equal(Object.hasOwn(archived.draftArchives[0], "draft"), false);
  assert.deepEqual((await templates.get(limited, id)).draftArchives, []);
  const handle = archived.draftArchives[0].id;
  await assert.rejects(() => templates.mutate(admin, id, "restore-draft", { revision: saved.revision, id: handle }), {
    statusCode: 409
  });
  await assert.rejects(() => templates.mutate(admin, id, "purge-draft", { revision: archived.revision, id: handle }), {
    statusCode: 400
  });
  const edited = await templates.mutate(admin, id, "save", {
    revision: archived.revision,
    draft: { ...archived.draft, subject: "Newer draft" }
  });
  await assert.rejects(() => templates.mutate(admin, id, "restore-draft", { revision: edited.revision, id: handle }), {
    statusCode: 409
  });
  const reset = await templates.mutate(admin, id, "save", { revision: edited.revision, draft: archived.draft });
  const restored = await templates.mutate(admin, id, "restore-draft", { revision: reset.revision, id: handle });
  assert.equal(restored.draft.subject, "Fixture archived draft");
  assert.deepEqual(restored.draftArchives, []);
  assert.equal(restored.published, null);
  const again = await templates.mutate(admin, id, "archive-draft", { revision: restored.revision });
  const purged = await templates.mutate(admin, id, "purge-draft", {
    revision: again.revision,
    id: again.draftArchives[0].id,
    confirm: "PURGE"
  });
  assert.deepEqual(purged.draftArchives, []);
  assert.equal(configWrites, 0);
  await assert.rejects(() => templates.mutate(admin, "email:layout", "archive-draft", { revision: 1 }), {
    statusCode: 403
  });
});
