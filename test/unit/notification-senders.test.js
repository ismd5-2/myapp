const test = require("node:test");
const assert = require("node:assert/strict");
const { serialize } = require("../../services/notification");

test("user notifications expose only sender name/avatar, including a deleted-user fallback", () => {
  const item = serialize({
    _id: "notice",
    source: "user",
    sender: {
      name: "Quang",
      avatar: "/uploads/avatars/quang.png",
      email: "private@example.com",
      passwordHash: "private"
    },
    title: "Hello",
    message: "Message"
  });
  assert.deepEqual(item.sender, { type: "user", name: "Quang", avatar: "/uploads/avatars/quang.png" });
  assert.equal(JSON.stringify(item).includes("private"), false);
  assert.deepEqual(serialize({ source: "user", sender: null }, "vi").sender, {
    type: "user",
    name: "Người dùng",
    avatar: ""
  });
});

test("system and legacy notifications use the currently configured site logo/name", () => {
  const previous = globalThis.configs;
  globalThis.configs = { app_name: "QuangIT", site_logo: "/uploads/site/logo.png" };
  try {
    const item = serialize({ title: "System", message: "Message" });
    assert.deepEqual(item.sender, { type: "system", name: "QuangIT", avatar: "/uploads/site/logo.png" });
    globalThis.configs.site_logo = "/uploads/site/new-logo.png";
    assert.equal(serialize({ source: "system" }).sender.avatar, "/uploads/site/new-logo.png");
  } finally {
    globalThis.configs = previous;
  }
});
