const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const notifications = require("../../services/androidNotifications");
const input = () => ({
  packages: ["com.example.app"],
  events: [
    {
      eventId: crypto.randomUUID(),
      packageName: "com.example.app",
      appName: "Ví dụ",
      postedAt: Date.now(),
      title: "Tiếng Việt 👋",
      text: "Body",
      attachments: "never forwarded"
    }
  ]
});
test("notifications accept bounded selected-app text and strip undeclared fields", () => {
  const result = notifications.batch(input());
  assert.equal(result[0].title, "Tiếng Việt 👋");
  assert.equal(result[0].attachments, undefined);
});
test("notifications reject malformed, oversized and unselected app events", () => {
  for (const change of [
    b => (b.packages = []),
    b => (b.packages = ["invalid/package"]),
    b => (b.events[0].eventId = "bad"),
    b => (b.events[0].packageName = "com.other.app"),
    b => (b.events[0].title = "x".repeat(301)),
    b => (b.events[0].text = "x".repeat(4001)),
    b => (b.events[0].postedAt = -1),
    b => (b.events[0].appName = 123),
    b => (b.events = Array(21).fill(b.events[0]))
  ]) {
    const b = input();
    change(b);
    assert.throws(() => notifications.batch(b), /invalid/);
  }
});
