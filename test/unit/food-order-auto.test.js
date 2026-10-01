const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("examples/addons/food-order/assets/admin.js", "utf8");
const order = (mode = "dine_in") => ({
  id: "one",
  code: "FO1",
  status: "new",
  customer: { mode, table: "B1", phone: "0941234567", address: "12 Nguyễn Huệ" },
  items: [
    { name: "Gà Tần", quantity: 1, selections: [{ name: "bào ngư", quantity: 3 }] },
    { name: "Cháo Bồ câu", quantity: 2, selections: [] }
  ]
});
function element() {
  return {
    dataset: {},
    children: [],
    listeners: {},
    isConnected: true,
    append(...items) {
      this.children.push(...items);
    },
    prepend(item) {
      this.children.unshift(item);
    },
    replaceChildren(...items) {
      this.children = items;
    },
    get lastElementChild() {
      return this.children.at(-1);
    },
    setAttribute() {},
    addEventListener(name, handler) {
      this.listeners[name] = handler;
    }
  };
}
async function setup(request) {
  const content = element(),
    notice = element(),
    auto = element(),
    orders = element();
  auto.dataset.tab = "auto";
  orders.dataset.tab = "orders";
  const host = element();
  host.querySelector = selector => (selector === "[data-admin-content]" ? content : notice);
  host.querySelectorAll = () => [orders, auto];
  const spoken = [],
    events = {};
  let poll;
  const document = {
    hidden: false,
    body: element(),
    createElement: element,
    addEventListener(name, fn) {
      events[name] = fn;
    },
    removeEventListener() {}
  };
  const window = {
    addEventListener() {},
    removeEventListener() {},
    speechSynthesis: {
      getVoices: () => [{ lang: "vi-VN" }],
      speak: speech => spoken.push(speech.text),
      cancel() {}
    }
  };
  const context = {
    window,
    document,
    location: { search: "" },
    URLSearchParams,
    SpeechSynthesisUtterance: function (text) {
      this.text = text;
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setInterval(fn) {
      poll = fn;
      return 1;
    },
    clearInterval() {},
    App: { request: async (url, options) => ({ data: url.endsWith("/context") ? {} : await request(url, options) }) }
  };
  vm.runInNewContext(source, context);
  await window.FoodOrderAdmin({ querySelector: () => host });
  return { window, document, auto, orders, spoken, events, poll: () => poll() };
}
test("announcement reads quantities, topping snapshots and all fulfillment destinations", async () => {
  const ui = await setup(async () => ({ items: [], total: 0, page: 1, pages: 1 }));
  const text = ui.window.FoodOrderAnnouncement(order());
  assert.match(text, /Gà Tần x 1 phần, thêm 3 bào ngư mỗi phần/);
  assert.match(text, /Cháo Bồ câu x 2 phần/);
  assert.match(text, /Đến từ Bàn B1.*Địa chỉ Bàn B1/);
  assert.match(ui.window.FoodOrderAnnouncement(order("takeaway")), /Đến từ 0941234567.*Địa chỉ Mang về/);
  assert.match(ui.window.FoodOrderAnnouncement(order("delivery")), /Địa chỉ Giao tới 12 Nguyễn Huệ/);
});
test("auto tab receives once, polls new arrivals, and stops outside the visible tab", async () => {
  let pending = [order()],
    posts = 0;
  const ui = await setup(async (url, options) => {
    if (options?.method === "POST") {
      assert.deepEqual(JSON.parse(JSON.stringify(options.body)), { from: "new", status: "confirmed" });
      posts++;
      const accepted = pending.shift();
      return { ...accepted, status: "confirmed" };
    }
    return { items: url.includes("status=new") ? pending.slice() : [], total: 0, page: 1, pages: 1 };
  });
  await ui.poll();
  assert.equal(posts, 0);
  await ui.auto.listeners.click();
  assert.equal(posts, 1);
  await ui.poll();
  assert.equal(posts, 1);
  assert.equal(ui.spoken.filter(s => s.startsWith("Có một đơn mới")).length, 1);
  pending.push(order());
  ui.document.hidden = true;
  await ui.poll();
  assert.equal(posts, 1);
  ui.document.hidden = false;
  await ui.poll();
  assert.equal(posts, 2);
  await ui.orders.listeners.click();
  pending.push(order());
  await ui.poll();
  assert.equal(posts, 2);
});
test("a competing receiver conflict is not announced", async () => {
  const ui = await setup(async (url, options) => {
    if (options?.method === "POST") throw Object.assign(new Error("Conflict"), { status: 409 });
    return { items: url.includes("status=new") ? [order()] : [], total: 0, page: 1, pages: 1 };
  });
  await ui.auto.listeners.click();
  assert.equal(ui.spoken.filter(s => s.startsWith("Có một đơn mới")).length, 0);
});
test("leaving the tab during a queue fetch prevents acceptance and overlapping polls", async () => {
  let resolveQueue,
    fetches = 0,
    posts = 0,
    armed = false;
  const ui = await setup(async (url, options) => {
    if (options?.method === "POST") {
      posts++;
      return order();
    }
    if (armed && url.includes("status=new") && fetches === 0) {
      fetches++;
      return new Promise(resolve => {
        resolveQueue = resolve;
      });
    }
    return { items: [], total: 0, page: 1, pages: 1 };
  });
  armed = true;
  const entering = ui.auto.listeners.click();
  await ui.poll();
  assert.equal(fetches, 1);
  await ui.orders.listeners.click();
  resolveQueue({ items: [order()] });
  await entering;
  assert.equal(posts, 0);
});
