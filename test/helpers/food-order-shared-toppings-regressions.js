/** Shared topping references use authoritative catalog prices and immutable purchased snapshots. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const rateLimit = require("../../middleware/rateLimit");
const manager = require("../../services/addons/manager");
module.exports = async ({ api, authorized, guest, moderator }) => {
  const staff = "/api/addons/food-order",
    pub = "/share/food-order";
  let menu = (await api(staff + "/menu")).data;
  menu.restaurant.acceptOrders = true;
  menu.restaurant.minimumOrder = 0;
  menu.toppings = [{ id: "shared-abalone", name: "Bào ngư", price: 30000, unit: "con" }];
  const rice = menu.products.find(p => p.id === "rice");
  rice.price = 60000;
  rice.groups = [
    {
      id: "topping",
      name: "Topping",
      kind: "topping",
      options: [{ id: "rice-abalone", toppingId: "shared-abalone", name: "Spoofed", price: 1, unit: "bad" }]
    }
  ];
  menu.products.push({
    ...structuredClone(rice),
    id: "pigeon",
    name: "Bồ câu tần",
    price: 80000,
    groups: [
      {
        id: "topping",
        name: "Topping",
        kind: "topping",
        options: [{ id: "pigeon-abalone", toppingId: "shared-abalone" }]
      }
    ]
  });
  const save = async value => api(staff + "/menu", authorized, "PUT", value);
  let result = await save(menu);
  assert.equal(result.status, 200);
  menu = result.data;
  const option = (menu, productId) => menu.products.find(p => p.id === productId).groups[0].options[0];
  for (const productId of ["rice", "pigeon"]) {
    assert.equal(option(menu, productId).price, 30000);
    assert.equal(option(menu, productId).name, "Bào ngư");
    assert.equal(option(menu, productId).unit, "con");
  }
  const raw = await mongoose.model("food-order:Menu").findById("main").lean();
  assert.deepEqual(
    option(raw, "rice"),
    { id: "rice-abalone", toppingId: "shared-abalone" },
    "linked dishes store references, not duplicate topping definitions"
  );
  const publicMenu = (await api(pub + "/menu", guest)).data;
  assert.equal(publicMenu.toppings, undefined);
  assert.equal(option(publicMenu, "rice").toppingId, undefined);
  assert.equal(option(publicMenu, "pigeon").price, 30000);
  assert.equal((await api(staff + "/menu", moderator.headers, "PUT", menu)).status, 403);
  const oldEditor = structuredClone(menu);
  delete oldEditor.toppings;
  menu = (await save(oldEditor)).data;
  assert.equal(menu.toppings.length, 1, "older menu editors preserve the shared catalog");
  for (const patch of [{ price: -1 }, { price: 1.5 }, { unit: "" }, { name: "" }, { id: "bad/id" }]) {
    assert.equal((await save({ ...menu, toppings: [{ ...menu.toppings[0], ...patch }] })).status, 400);
  }
  assert.equal((await save({ ...menu, toppings: [...menu.toppings, ...menu.toppings] })).status, 400);
  assert.equal((await save({ ...menu, toppings: [] })).status, 400, "cannot delete a topping still used by a dish");
  const missing = structuredClone(menu);
  option(missing, "rice").toppingId = "missing";
  assert.equal((await save(missing)).status, 400);
  const size = structuredClone(menu);
  size.products.find(p => p.id === "rice").groups[0].kind = "size";
  assert.equal((await save(size)).status, 400, "shared toppings cannot be used as sizes");
  const duplicate = structuredClone(menu);
  duplicate.products.find(p => p.id === "rice").groups[0].options.push({ id: "second", toppingId: "shared-abalone" });
  assert.equal((await save(duplicate)).status, 400);
  const request = {
    menuRevision: menu.revision,
    token: crypto.randomBytes(32).toString("hex"),
    customer: { mode: "dine_in", table: "B1" },
    items: [
      {
        productId: "rice",
        quantity: 2,
        selections: [{ groupId: "topping", optionId: "rice-abalone", quantity: 3 }],
        note: "Không hành"
      },
      {
        productId: "pigeon",
        quantity: 1,
        selections: [{ groupId: "topping", optionId: "pigeon-abalone", quantity: 1 }],
        note: "Ít cay"
      }
    ]
  };
  const post = payload => {
    rateLimit.reset();
    return api(pub + "/orders", guest, "POST", payload);
  };
  const order = await post(request);
  assert.equal(order.status, 200);
  assert.equal(order.data.total, 410000);
  assert.equal(order.data.items[0].selections[0].quantity, 3);
  assert.equal(order.data.items[0].note, "Không hành");
  menu.toppings[0] = { ...menu.toppings[0], name: "Bào ngư loại 1", price: 35000, unit: "cái" };
  menu = (await save(menu)).data;
  for (const productId of ["rice", "pigeon"]) {
    assert.equal(option(menu, productId).price, 35000);
    assert.equal(option(menu, productId).unit, "cái");
    assert.equal(option(menu, productId).name, "Bào ngư loại 1");
  }
  assert.equal((await post(request)).data.id, order.data.id, "menu change does not duplicate a checkout retry");
  const old = (await api(pub + "/orders/" + order.data.id, { ...guest, "x-order-token": request.token })).data;
  assert.equal(old.total, 410000);
  assert.equal(old.items[0].selections[0].price, 30000);
  assert.equal(old.items[0].selections[0].unit, "con");
  assert.equal(old.items[0].selections[0].name, "Bào ngư");
  assert.equal(
    (await post({ ...request, token: crypto.randomBytes(32).toString("hex") })).status,
    409,
    "stale menu cannot buy obsolete shared prices"
  );
  const fresh = await post({ ...request, menuRevision: menu.revision, token: crypto.randomBytes(32).toString("hex") });
  assert.equal(fresh.data.total, 445000);
  assert.equal(fresh.data.items[0].selections[0].unit, "cái");
  await manager.enabled("food-order", false);
  await manager.enabled("food-order", true);
  menu = (await api(staff + "/menu")).data;
  assert.equal(menu.toppings[0].price, 35000, "shared library survives disable/restart");
  // A used topping can be deleted only after all dishes explicitly detach its references.
  for (const p of menu.products) for (const g of p.groups) g.options = g.options.map(({ toppingId, ...o }) => o);
  menu.toppings = [];
  menu = (await save(menu)).data;
  assert.equal(menu.toppings.length, 0);
  assert.equal(option(menu, "rice").price, 35000, "detached inline topping remains usable");
  await mongoose.model("food-order:Order").deleteMany({});
};
