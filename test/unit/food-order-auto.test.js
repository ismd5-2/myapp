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
function element(tag = "") {
  return {
    tag,
    style: {},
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
async function setup(request, settings = {}) {
  const content = element(),
    notice = element(),
    menu = element(),
    orders = element(),
    statistics = element();
  menu.dataset.tab = "menu";
  orders.dataset.tab = "orders";
  statistics.dataset.tab = "statistics";
  const host = element();
  host.querySelector = selector => (selector === "[data-admin-content]" ? content : notice);
  host.querySelectorAll = () => [orders, menu, statistics];
  const spoken = [],
    events = {},
    infiniteHandles = [];
  const socketEvents = {};
  const utterances = [],
    voiceEvents = {},
    storage = settings.storage || new Map();
  let cancellations = 0;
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
    App: {
      socket: {
        on(name, fn) {
          socketEvents[name] = fn;
        },
        off(name) {
          delete socketEvents[name];
        }
      }
    },
    addEventListener() {},
    removeEventListener() {},
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    speechSynthesis: {
      getVoices: () => settings.voices || [{ name: "Vietnamese", voiceURI: "vi", lang: "vi-VN" }],
      speak: speech => {
        spoken.push(speech.text);
        utterances.push(speech);
      },
      cancel() {
        cancellations++;
      },
      addEventListener(name, fn) {
        voiceEvents[name] = fn;
      },
      removeEventListener(name) {
        delete voiceEvents[name];
      }
    }
  };
  const context = {
    window,
    document,
    location: { search: settings.search || "" },
    URLSearchParams,
    SpeechSynthesisUtterance: function (text) {
      this.text = text;
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setInterval() {
      throw new Error("Live order updates must not poll.");
    },
    clearInterval() {},
    App: {
      formatDateTime: require("../../services/siteTime").formatDateTime,
      confirm: async message => settings.confirm?.(message),
      actionNotice() {},
      toast() {},
      infiniteTable: options => {
        const handle = {
          ...options,
          check: async () => {},
          destroy() {
            this.destroyed = true;
          },
          reset() {}
        };
        infiniteHandles.push(handle);
        return handle;
      },
      request: async (url, options) => ({
        data: url.endsWith("/context")
          ? { canEditMenu: settings.canEdit === true, recipients: [] }
          : await request(url, options)
      })
    }
  };
  vm.runInNewContext(source, context);
  await window.FoodOrderAdmin({ querySelector: () => host });
  return {
    window,
    document,
    menu,
    orders,
    statistics,
    spoken,
    events,
    content,
    utterances,
    storage,
    voiceEvents,
    cancellations: () => cancellations,
    infiniteHandles,
    change: () => socketEvents["food-order:changed"](),
    reconnect: () => socketEvents.connect()
  };
}
const emptyQueue = async () => ({ items: [], total: 0, page: 1, pages: 1 });
const find = (element, predicate) =>
  predicate(element) ? element : element.children.map(child => find(child, predicate)).find(Boolean);
const toggle = async (ui, name, checked) => {
  const input = find(ui.content, e => e.dataset.switch === name);
  input.checked = checked;
  await input.listeners.change();
};
test("announcement reads portions, toppings and all fulfillment destinations", async () => {
  const ui = await setup(emptyQueue);
  const text = ui.window.FoodOrderAnnouncement(order());
  assert.match(text, /Gà Tần x 1 phần, thêm 3 bào ngư mỗi phần/);
  assert.match(text, /Cháo Bồ câu x 2 phần/);
  assert.match(text, /Đến từ Bàn B1.*Địa chỉ Bàn B1/);
  assert.match(ui.window.FoodOrderAnnouncement(order("takeaway")), /Địa chỉ Mang về/);
  assert.match(ui.window.FoodOrderAnnouncement(order("delivery")), /Địa chỉ Giao tới 12 Nguyễn Huệ/);
});
test("orders update and read new arrivals with acceptance off; switches are independent", async () => {
  let pending = [order()],
    posts = 0;
  const ui = await setup(async (url, options) => {
    if (options?.method === "POST") {
      posts++;
      return { ...pending.shift(), status: "confirmed" };
    }
    return { items: url.endsWith("page=1") ? pending.slice() : [], total: 0, page: 1, pages: 1 };
  });
  await ui.change();
  await ui.change();
  assert.equal(posts, 0);
  assert.equal(ui.spoken.filter(s => s.startsWith("Có một đơn mới")).length, 1);
  await toggle(ui, "voice", false);
  const count = ui.spoken.length;
  await toggle(ui, "receive", true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(posts, 1);
  assert.equal(ui.spoken.length, count);
  assert.equal(find(ui.content, e => e.dataset.switch === "voice").checked, false);
});
test("acceptance and mute persist per browser and stop when hidden or in settings", async () => {
  const storage = new Map([["food-order-voice", JSON.stringify({ receive: true, enabled: false })]]);
  let posts = 0;
  const ui = await setup(
    async (url, options) => {
      if (options?.method === "POST") {
        posts++;
        return order();
      }
      return { items: [], total: 0, page: 1, pages: 1 };
    },
    { storage }
  );
  assert.equal(find(ui.content, e => e.dataset.switch === "receive").checked, true);
  assert.equal(find(ui.content, e => e.dataset.switch === "voice").checked, false);
  ui.document.hidden = true;
  await ui.change();
  assert.equal(posts, 0);
  ui.document.hidden = false;
  await ui.menu.listeners.click();
  await ui.change();
  assert.equal(posts, 0);
  await ui.orders.listeners.click();
  assert.equal(find(ui.content, e => e.dataset.switch === "voice").checked, false);
});
test("competing receiver conflicts do not announce an accepted order", async () => {
  const storage = new Map([["food-order-voice", JSON.stringify({ receive: true })]]);
  let armed = false,
    posts = 0,
    returned = false;
  const ui = await setup(
    async (url, options) => {
      if (options?.method === "POST") {
        posts++;
        throw Object.assign(new Error("Conflict"), { status: 409 });
      }
      if (armed && !returned && url.includes("status=new")) {
        returned = true;
        return { items: [order()] };
      }
      return { items: [], total: 0, page: 1, pages: 1 };
    },
    { storage }
  );
  armed = true;
  await ui.change();
  assert.equal(posts, 1);
  assert.equal(ui.spoken.length, 0);
});
test("leaving orders during a pending queue fetch stops acceptance and overlapping socket updates", async () => {
  let resolveQueue,
    fetches = 0,
    armed = false,
    posts = 0;
  const storage = new Map([["food-order-voice", JSON.stringify({ receive: true })]]);
  const ui = await setup(
    async (url, options) => {
      if (options?.method === "POST") {
        posts++;
        return order();
      }
      if (armed && url.includes("status=new")) {
        fetches++;
        return new Promise(resolve => {
          resolveQueue = resolve;
        });
      }
      return { items: [], total: 0, page: 1, pages: 1 };
    },
    { storage }
  );
  armed = true;
  const pending = ui.change();
  await ui.change();
  assert.equal(fetches, 1);
  await ui.menu.listeners.click();
  resolveQueue({ items: [order()] });
  await pending;
  assert.equal(posts, 0);
});
test("settings choose a device voice and preserve the independent mute switch", async () => {
  const voices = [
    { name: "Female", voiceURI: "female", lang: "vi-VN" },
    { name: "Male", voiceURI: "male", lang: "vi-VN" }
  ];
  const ui = await setup(emptyQueue, { voices });
  await ui.menu.listeners.click();
  const select = find(ui.content, e =>
    e.children.some(c => c.value === "" && c.textContent === "Tự động chọn giọng tiếng Việt")
  );
  select.value = JSON.stringify(["male", "vi-VN"]);
  select.listeners.change();
  assert.equal(ui.utterances.at(-1).voice.voiceURI, "male");
  await ui.orders.listeners.click();
  await toggle(ui, "voice", false);
  const count = ui.spoken.length;
  await ui.menu.listeners.click();
  select.value = JSON.stringify(["female", "vi-VN"]);
  const nextSelect = find(ui.content, e => e.listeners.change && e.children.some(c => c.value === ""));
  nextSelect.value = JSON.stringify(["female", "vi-VN"]);
  nextSelect.listeners.change();
  assert.equal(ui.spoken.length, count);
  const restored = await setup(emptyQueue, { voices, storage: ui.storage });
  assert.equal(find(restored.content, e => e.dataset.switch === "voice").checked, false);
  await restored.menu.listeners.click();
  const saved = find(restored.content, e => e.listeners.change && e.children.some(c => c.value === ""));
  assert.equal(saved.value, JSON.stringify(["female", "vi-VN"]));
});
test("settings refresh asynchronously loaded voices without a wrong-language fallback", async () => {
  const settings = { voices: [{ name: "English", voiceURI: "en", lang: "en-US" }] };
  const ui = await setup(emptyQueue, settings);
  await ui.menu.listeners.click();
  assert.equal(ui.spoken.length, 0);
  settings.voices.push({ name: "Vietnamese", voiceURI: "vi", lang: "vi-VN" });
  ui.voiceEvents.voiceschanged();
  const select = find(ui.content, e => e.listeners.change && e.children.some(c => c.value === ""));
  select.listeners.change();
  assert.equal(ui.utterances.at(-1).voice.voiceURI, "vi");
});

test("feedback sits below statistics and its pagination leaves report cards intact", async () => {
  let reviewPage = 1,
    published;
  const ui = await setup(
    async (url, options) => {
      if (url.includes("/statistics")) return { topProducts: [], daily: [], orders: 9 };
      if (url.includes("/visibility")) {
        published = options.body.visible;
        return { visible: published };
      }
      if (url.includes("/feedback")) {
        reviewPage = Number(new URL("http://test" + url).searchParams.get("page"));
        return {
          total: 31,
          page: reviewPage,
          pages: 2,
          items: [{ orderId: "one", productId: "rice", productName: "Gà", rating: 5, comment: "Ngon", visible: false }]
        };
      }
      return { items: [], total: 0, page: 1, pages: 1 };
    },
    { canEdit: true }
  );
  await ui.statistics.listeners.click();
  const report = find(ui.content, e => e.dataset.stat === "Đơn đặt");
  assert.ok(report);
  await toggle(ui, "feedback", true);
  assert.equal(published, true);
  const scroller = ui.infiniteHandles.at(-1);
  assert.equal(scroller.threshold, 0.8);
  assert.ok(scroller.hasMore());
  await scroller.loadMore();
  assert.equal(reviewPage, 2);
  assert.equal(
    find(ui.content, e => e.dataset.stat === "Đơn đặt"),
    report
  );
});
test("QR generation remains available to staff inside restaurant settings", async () => {
  const ui = await setup(async url => {
    if (url.includes("/table-qr"))
      return { table: "B1", url: "https://ismd5.test/addons/restaurant/B1", image: "data:image/png;base64,test" };
    return { items: [], total: 0, page: 1, pages: 1 };
  });
  await ui.menu.listeners.click();
  const form = find(ui.content, e => e.tag === "form");
  assert.ok(form);
  await form.listeners.submit({ preventDefault() {} });
  assert.ok(find(ui.content, e => e.download === "QR-ban-B1.png"));
});
test("public restaurant reviews render safely and disappear when none are published", () => {
  const ejs = require("ejs");
  const template = fs.readFileSync("examples/addons/food-order/views/menu.ejs", "utf8");
  const data = {
    i18n: { language: "vi", messages: require("../../services/i18n").bundle("vi") },
    t: require("../../services/i18n").translator("vi"),
    csrfToken: "test",
    user: null,
    presentation: {},
    menu: {
      restaurant: { name: "Quán", tagline: "Menu", hours: "", accent: "#000", acceptOrders: true },
      reviews: [{ productName: "Gà", rating: 5, comment: '<script>alert("test")</script>' }]
    }
  };
  const html = ejs.render(template, data);
  assert.match(html, /Khách hàng nói về quán/);
  assert.match(html, /&lt;script&gt;/);
  assert.ok(!html.includes('<script>alert("test")</script>'));
  data.menu.reviews = [];
  assert.ok(!ejs.render(template, data).includes('class="customer-reviews"'));
});

test("socket reconnect catches up orders received while disconnected", async () => {
  let queue = [];
  const ui = await setup(async url => ({
    items: url.includes("status=new") ? queue : [],
    total: 0,
    page: 1,
    pages: 1
  }));
  queue = [order()];
  await ui.reconnect();
  assert.equal(ui.spoken.filter(message => message.startsWith("Có một đơn mới")).length, 1);
});

test("order cards append 10 per scroll and preserve earlier cards", async () => {
  const requested = [];
  const ui = await setup(async url => {
    if (url.includes("/orders?")) {
      requested.push(url);
      if (!url.includes("limit=10")) return { items: [], total: 0, page: 1, pages: 1 };
      const page = Number(new URL("http://test" + url).searchParams.get("page"));
      const count = page === 3 ? 3 : 10;
      return {
        items: Array.from({ length: count }, (_, i) => ({
          ...order(),
          id: `order-${page}-${i}`,
          code: `FO-${page}-${i}`,
          createdAt: "2026-10-18T00:00:00.000Z"
        })),
        total: 23,
        page,
        pages: 3
      };
    }
    return { items: [], total: 0, page: 1, pages: 1 };
  });
  const infinite = ui.infiniteHandles.at(-1);
  assert.equal(infinite.threshold, 0.8);
  assert.equal(infinite.target.children.length, 10);
  assert.ok(find(infinite.target, e => e.textContent === "FO-1-0 · 18/10/2026 07:00:00"));
  assert.equal(infinite.hasMore(), true);
  await infinite.loadMore();
  assert.equal(infinite.target.children.length, 20);
  await infinite.loadMore();
  assert.equal(infinite.target.children.length, 23);
  assert.equal(infinite.hasMore(), false);
  assert.equal(requested.filter(url => url.includes("limit=10")).length, 3);
});

test("counter keeps accepted work visible, filters by service and requires cancellation confirmation", async () => {
  let allow = false;
  const reads = [],
    writes = [];
  const pending = {
    ...order(),
    nextStatuses: ["confirmed", "cancelled"],
    total: 54000,
    createdAt: "2026-12-01T11:10:00Z"
  };
  const ui = await setup(
    async (url, options) => {
      if (options?.method === "POST") {
        writes.push(options.body);
        throw Object.assign(new Error("Someone else accepted"), { status: 409 });
      }
      if (!url.includes("limit=10")) return emptyQueue();
      reads.push(url);
      return { items: [pending], counts: { new: 1 }, total: 1, pages: 1 };
    },
    { confirm: () => allow }
  );
  assert.match(reads[0], /status=active/);
  assert.match(reads[0], /sort=oldest/);
  assert.match(reads[0], /summary=1/);
  const cancel = find(ui.content, e => e.dataset.next === "cancelled");
  await cancel.listeners.click();
  assert.equal(writes.length, 0);
  allow = true;
  await cancel.listeners.click();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].from, "new");
  assert.equal(writes[0].status, "cancelled");
  assert.equal(reads.length, 2, "refresh after a conflicting change");
  await find(ui.content, e => e.dataset.stage === "preparing").listeners.click();
  assert.match(reads.at(-1), /status=preparing/);
  const mode = find(ui.content, e => e.tag === "select" && e.children.some(c => c.value === "delivery"));
  mode.value = "delivery";
  mode.listeners.change();
  assert.match(reads.at(-1), /mode=delivery/);
});
test("notification link selects the exact order even outside the first page", async () => {
  let url = "";
  await setup(
    async path => {
      if (path.includes("limit=10")) url = path;
      return emptyQueue();
    },
    { search: "?order=aaaaaaaa-1111-2222-3333-444444444444" }
  );
  assert.match(url, /status=all/);
  assert.match(url, /id=aaaaaaaa-1111-2222-3333-444444444444/);
});
test("automatic acceptance processes the oldest 30 then drains the remaining queue", async () => {
  const storage = new Map([["food-order-voice", JSON.stringify({ receive: true, enabled: false })]]);
  const waiting = Array.from({ length: 32 }, (_, i) => ({ ...order(), id: String(i) }));
  const accepted = [];
  const paths = [];
  await setup(
    async (url, options) => {
      if (options?.method === "POST") {
        accepted.push(url.split("/").at(-2));
        return waiting.shift();
      }
      if (url.includes("limit=10")) return emptyQueue();
      paths.push(url);
      return { items: waiting.slice(0, 30) };
    },
    { storage }
  );
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(paths.length, 2);
  assert.ok(paths.every(path => path.includes("sort=oldest")));
  assert.deepEqual(
    accepted,
    Array.from({ length: 32 }, (_, i) => String(i))
  );
});
