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
async function setup(request, settings = {}) {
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
  return {
    window,
    document,
    auto,
    orders,
    spoken,
    events,
    content,
    utterances,
    storage,
    voiceEvents,
    cancellations: () => cancellations,
    poll: () => poll()
  };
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

const emptyQueue = async () => ({ items: [], total: 0, page: 1, pages: 1 });
test("selects a specific voice, stores it and restores mute across panels and sessions", async () => {
  const voices = [
    { name: "English Male", voiceURI: "en", lang: "en-US" },
    { name: "Vietnamese Female", voiceURI: "female", lang: "vi-VN" },
    { name: "Vietnamese Male", voiceURI: "male", lang: "vi-VN" }
  ];
  const ui = await setup(emptyQueue, { voices });
  await ui.auto.listeners.click();
  const controls = ui.content.children[1];
  const select = controls.children[0].children[0],
    toggle = controls.children[1];
  assert.equal(ui.utterances.at(-1).voice.voiceURI, "female");
  select.value = JSON.stringify(["male", "vi-VN"]);
  select.listeners.change();
  assert.equal(ui.utterances.at(-1).voice.voiceURI, "male");
  const spoken = ui.spoken.length,
    cancelled = ui.cancellations();
  await toggle.listeners.click();
  assert.equal(toggle.textContent, "Bật giọng đọc");
  assert.equal(ui.cancellations(), cancelled + 1);
  assert.equal(ui.spoken.length, spoken);
  await ui.orders.listeners.click();
  await ui.auto.listeners.click();
  assert.equal(ui.spoken.length, spoken);
  const restored = await setup(emptyQueue, { voices, storage: ui.storage });
  await restored.auto.listeners.click();
  const savedControls = restored.content.children[1];
  assert.equal(savedControls.children[0].children[0].value, JSON.stringify(["male", "vi-VN"]));
  assert.equal(restored.spoken.length, 0);
  await savedControls.children[1].listeners.click();
  assert.equal(restored.utterances.at(-1).voice.voiceURI, "male");
  assert.equal(savedControls.children[1].textContent, "Tắt giọng đọc");
});
test("waits for Vietnamese voices instead of defaulting to another language", async () => {
  const settings = { voices: [{ name: "English Male", voiceURI: "en", lang: "en-US" }] };
  const ui = await setup(emptyQueue, settings);
  await ui.auto.listeners.click();
  assert.equal(ui.spoken.length, 0);
  assert.match(ui.content.children[2].textContent, /Chưa có giọng phù hợp/);
  settings.voices.push({ name: "Vietnamese Female", voiceURI: "female", lang: "vi-VN" });
  ui.voiceEvents.voiceschanged();
  const select = ui.content.children[1].children[0].children[0];
  assert.equal(select.children.length, 3);
  select.listeners.change();
  assert.equal(ui.utterances.at(-1).voice.voiceURI, "female");
});
test("missing saved voice remains explicit rather than silently switching", async () => {
  const storage = new Map([
    ["food-order-voice", JSON.stringify({ enabled: true, voice: JSON.stringify(["missing", "vi-VN"]) })]
  ]);
  const ui = await setup(emptyQueue, { storage });
  await ui.auto.listeners.click();
  assert.equal(ui.spoken.length, 0);
  assert.match(ui.content.children[1].children[0].children[0].children.at(-1).textContent, /hiện không có/);
});
