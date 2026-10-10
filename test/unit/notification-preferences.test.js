const { viewSource } = require("../helpers/view-source");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const User = require("../../models/User");
const Notification = require("../../models/Notification");
const preferences = require("../../services/notificationPreferences");

const root = path.resolve(__dirname, "../..");
const read = file => viewSource(file);

test("notification preference defaults preserve legacy push behavior without enabling optional email", () => {
  const enabled = preferences.effective({ settings: { notification: true } });
  const disabled = preferences.effective({ settings: { notification: false } });

  assert.deepEqual(enabled.security, { inApp: true, email: true, push: true, locked: true });
  for (const category of preferences.OPTIONAL_CATEGORIES) {
    assert.equal(enabled[category].inApp, true);
    assert.equal(enabled[category].email, false);
    assert.equal(enabled[category].push, true);
    assert.equal(disabled[category].push, false);
  }
});

test("stored preferences override optional defaults but security remains mandatory", () => {
  const value = preferences.effective({
    settings: {
      notification: false,
      notificationPreferences: {
        system: { inApp: false, email: true, push: true },
        addons: { inApp: true, email: true, push: false }
      }
    }
  });
  assert.deepEqual(value.system, { inApp: false, email: true, push: true, locked: false });
  assert.deepEqual(value.addons, { inApp: true, email: true, push: false, locked: false });
  assert.deepEqual(value.security, { inApp: true, email: true, push: true, locked: true });
});

test("notification preference validator rejects attempts to disable security channels", () => {
  assert.throws(
    () => preferences.validateInput({ preferences: { security: { push: false } } }),
    error => error?.statusCode === 400 || error?.status === 400
  );
  assert.deepEqual(
    preferences.validateInput({
      preferences: {
        security: { inApp: true, email: true, push: true },
        system: { inApp: false, email: true, push: false }
      }
    }),
    { system: { inApp: false, email: true, push: false } }
  );
});

test("User and Notification schemas persist bounded preference/category fields", () => {
  const user = new User({
    name: "Test",
    email: "test@example.com",
    passwordHash: "hash",
    settings: { notificationPreferences: { messages: { inApp: false, email: true, push: false } } }
  });
  assert.equal(user.settings.notificationPreferences.messages.email, true);

  const notice = new Notification({
    user: user._id,
    category: "addons",
    visible: false,
    titleKey: "notifications.system_title",
    messageKey: "notifications.system_message"
  });
  assert.equal(notice.category, "addons");
  assert.equal(notice.visible, false);
});

test("notification delivery core filters hidden inbox rows and gates email/push by preferences", () => {
  const source = read("services/notification.js");
  const push = read("services/push.js");
  assert.match(source, /visible: channel\.inApp === true/);
  assert.match(source, /visible: \{ \$ne: false \}/);
  assert.match(source, /channel\.email === true && !skipEmail/);
  assert.match(source, /channel\.push === true && !skipPush/);
  assert.match(push, /notificationPreferences\.enabled\(user, category, "push"\)/);
  assert.doesNotMatch(push, /user\.settings\?\.notification === false/);
});

test("security/admin/addon notification producers use their explicit categories", () => {
  assert.match(read("services/loginSecurity.js"), /category: "security"/);
  assert.match(read("services/loginSecurity.js"), /skipEmail: true/);
  assert.equal(
    require("../../services/notificationDraft").normalize({ userId: "a".repeat(24), title: "Test", message: "Test" })
      .category,
    "messages"
  );
  assert.equal(
    require("../../services/notificationDraft").normalize({
      userId: "a".repeat(24),
      title: "Test",
      message: "Test",
      category: "system"
    }).category,
    "system"
  );
  assert.match(read("services/addons/runtime.js"), /category: "addons"/);
  assert.match(read("services/addons/native.js"), /category: "addons"/);
});

test("notification preference API and Metronic profile tab are wired", async () => {
  const router = read("routers/notifications.js");
  const fragments = read("services/fragments.js");
  const content = read("views/themes/default/account/content.ejs");
  const view = read("views/themes/default/account/notifications.ejs");

  assert.match(router, /get\("\/preferences"/);
  assert.match(router, /patch\([\s\S]*"\/preferences"/);
  assert.match(fragments, /registerSection\("settings", "notifications"/);
  assert.match(content, /data-account-tab="notifications"/);
  assert.match(view, /form-check form-switch form-check-custom form-check-solid/);
  assert.match(view, /data-preference-category="<%=category%>"/);
  assert.doesNotMatch(view, /category === "security"/);
  assert.doesNotMatch(view, /preferences_required_hint|push_permission_hint|email_recipient/);
  assert.match(view, /\/api\/notifications\/preferences/);
  assert.doesNotMatch(view, /setInterval|setTimeout/);

  const html = await ejs.renderFile(path.join(root, "views/themes/default/account/notifications.ejs"), {
    t: key => key
  });
  assert.match(html, /data-notification-preferences/);
  assert.doesNotMatch(html, /data-preference-category="security"/);
  assert.match(html, /data-preference-category="account"/);
  assert.match(html, /data-preference-category="addons"/);
});
