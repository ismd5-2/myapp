const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
test("push worker displays an alert and opens only the authenticated same-origin inbox", async () => {
  const handlers = {},
    shown = [],
    opened = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../public/sw.js"), "utf8"), {
    URL,
    fetch: async () => ({
      ok: true,
      json: async () => ({
        data: {
          messages: {
            "frontend.notifications.new_notification": "Alerte",
            "frontend.notifications.open_app_to_read": "Ouvrez l’application"
          }
        }
      })
    }),
    self: {
      location: { origin: "https://example.com" },
      addEventListener: (name, fn) => {
        handlers[name] = fn;
      },
      registration: {
        showNotification: async (...args) => {
          shown.push(args);
        }
      },
      clients: {
        openWindow: async url => {
          opened.push(url);
        }
      }
    }
  });
  let work;
  handlers.push({
    data: { json: () => ({ title: "New alert", body: "Chi tiết thông báo ".repeat(30), url: "https://evil.invalid" }) },
    waitUntil: promise => {
      work = promise;
    }
  });
  await work;
  assert.equal(shown[0][0], "New alert");
  assert.equal(shown[0][1].body, "Chi tiết thông báo ".repeat(30));
  assert.equal(shown[0][1].data.url, "/profile?notifications=1");
  let closed = false;
  handlers.notificationclick({
    notification: {
      close: () => {
        closed = true;
      },
      data: { url: "https://evil.invalid" }
    },
    waitUntil: promise => {
      work = promise;
    }
  });
  await work;
  assert.equal(closed, true);
  assert.deepEqual(opened, ["https://example.com/profile?notifications=1"]);
  handlers.push({
    data: {
      json: () => {
        throw new Error("bad JSON");
      }
    },
    waitUntil: promise => {
      work = promise;
    }
  });
  await work;
  assert.equal(shown.length, 2, "malformed payload still gets a localized notification");
  assert.equal(shown[1][0], "Alerte");
  assert.equal(shown[1][1].body, "Ouvrez l’application");
});
