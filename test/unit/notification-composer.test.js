const test = require("node:test");
const assert = require("node:assert/strict");
const { normalize } = require("../../services/notificationDraft");
const config = require("../../services/config");
const settings = require("../../services/siteSettings");

const draft = { userId: "a".repeat(24), title: " Title ", message: " Message ", url: "/profile" };

test("admin drafts preserve legacy category and accept an explicit system sender", () => {
  assert.deepEqual(normalize(draft), {
    ...draft,
    title: "Title",
    message: "Message",
    category: "messages",
    type: "info"
  });
  assert.equal(normalize({ ...draft, category: "system", type: "warning" }).category, "system");
  assert.equal(normalize({ ...draft, url: "" }).url, "/");
});

test("composer rejects empty text, unsupported delivery categories and unsafe links", () => {
  for (const patch of [
    { title: "   " },
    { message: "   " },
    { title: "a".repeat(161) },
    { message: "a".repeat(2001) },
    { category: "security" },
    { type: "unknown" },
    { url: "//outside.example" },
    { url: "/\\outside.example" },
    { url: "javascript:alert(1)" },
    { url: "/profile\n" },
    { url: {} },
    { userId: "bad-id" }
  ])
    assert.throws(
      () => normalize({ ...draft, ...patch }),
      error => error.statusCode === 400
    );
});

test("announcement edits preserve snoozes; explicit reshow and re-enable advance the version", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    app_name: "Test",
    site_language: "vi",
    single_login_session: false,
    site_announcement_enabled: true,
    site_announcement_title: "Title",
    site_announcement_content: "Content",
    site_announcement_version: Date.now() + 10000
  };
  t.mock.method(config, "setMany", async records => {
    globalThis.configs = { ...globalThis.configs, ...Object.fromEntries(records.map(item => [item.key, item.value])) };
  });
  try {
    const initial = settings.get().announcement.version;
    assert.equal((await settings.update({ announcementContent: "Updated" })).announcement.version, initial);
    assert.equal((await settings.update({ appName: "Another name" })).announcement.version, initial);
    assert.equal((await settings.update({ announcementReshow: true })).announcement.version, initial + 1);
    await settings.update({ announcementEnabled: false });
    const disabled = settings.get().announcement.version;
    assert.equal((await settings.update({ announcementEnabled: true })).announcement.version, disabled + 1);
    await assert.rejects(settings.update({ announcementContent: "  " }), error => error.statusCode === 400);
    await assert.rejects(settings.update({ announcementReshow: "true" }), error => error.statusCode === 400);
    assert.equal(
      (await settings.update({ announcementEnabled: false, announcementContent: "" })).announcement.content,
      ""
    );
  } finally {
    globalThis.configs = previous;
  }
});

test("admin handler selects the sender/category and audits the actor without external delivery", async t => {
  const services = require("../../services");
  const User = require("../../models/User");
  const router = require("../../routers/admin");
  const route = router.stack.find(layer => layer.route?.path === "/notifications").route;
  const handler = route.stack[route.stack.length - 1].handle;
  const created = [];
  const audits = [];
  t.mock.method(User, "exists", async () => true);
  t.mock.method(services.notification, "create", async payload => {
    created.push(payload);
    return { id: "fixture" };
  });
  t.mock.method(services.audit, "record", async (req, data) => audits.push({ actor: req.user._id, ...data }));
  const actor = "b".repeat(24);
  const response = { apiSuccess: (_, code) => assert.equal(code, 201) };
  await handler(
    { body: { ...draft, category: "system", type: "warning" }, user: { _id: actor }, lang: "vi" },
    response
  );
  await handler({ body: draft, user: { _id: actor }, lang: "vi" }, response);
  assert.equal(created[0].senderId, null);
  assert.equal(created[0].category, "system");
  assert.equal(created[0].type, "warning");
  assert.equal(created[1].senderId, actor);
  assert.equal(created[1].category, "messages");
  assert.equal(audits[0].actor, actor);
  assert.equal(audits[0].metadata.userId, draft.userId);
});
