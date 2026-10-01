/** Linked groups resolve one catalog and preserve purchased prices and selection IDs. */
const assert = require("node:assert/strict"),
  crypto = require("node:crypto"),
  mongoose = require("mongoose");
const rateLimit = require("../../middleware/rateLimit");
const manager = require("../../services/addons/manager");
module.exports = async ({ api, authorized, guest }) => {
  const staff = "/api/addons/food-order",
    pub = "/share/food-order";
  let menu = (await api(staff + "/menu")).data;
  menu.restaurant.acceptOrders = true;
  menu.restaurant.minimumOrder = 0;
  menu.toppings = [
    { id: "abalone", name: "Bào ngư", price: 30000, unit: "con" },
    { id: "egg", name: "Trứng", price: 10000, unit: "quả" }
  ];
  menu.toppingGroups = [{ id: "shared-extras", name: "Gọi thêm", toppingIds: ["abalone", "egg"] }];
  const rice = menu.products.find(p => p.id === "rice"),
    pigeon = menu.products.find(p => p.id === "pigeon");
  rice.price = 60000;
  pigeon.price = 80000;
  rice.groups = [
    { id: "extras", groupId: "shared-extras", optionIds: [{ toppingId: "abalone", id: "legacy-abalone" }] }
  ];
  pigeon.groups = [{ id: "extras", groupId: "shared-extras" }];
  const save = value => api(staff + "/menu", authorized, "PUT", value);
  let result = await save(menu);
  assert.equal(result.status, 200);
  menu = result.data;
  const group = (menu, productId) => menu.products.find(p => p.id === productId).groups[0];
  assert.equal(group(menu, "rice").name, "Gọi thêm");
  assert.deepEqual(
    group(menu, "rice").options.map(o => o.id),
    ["legacy-abalone", "egg"]
  );
  assert.deepEqual(
    group(menu, "pigeon").options.map(o => o.id),
    ["abalone", "egg"]
  );
  const raw = await mongoose.model("food-order:Menu").findById("main").lean();
  assert.equal(group(raw, "rice").options, undefined, "dish stores a shared-group reference");
  const publicMenu = (await api(pub + "/menu", guest)).data;
  assert.equal(publicMenu.toppingGroups, undefined);
  assert.equal(group(publicMenu, "rice").groupId, undefined);
  assert.equal(group(publicMenu, "rice").options[0].price, 30000);
  const token = () => crypto.randomBytes(32).toString("hex");
  const payload = {
    menuRevision: menu.revision,
    token: token(),
    customer: { mode: "dine_in", table: "B1" },
    items: [
      { productId: "rice", quantity: 1, selections: [{ groupId: "extras", optionId: "legacy-abalone", quantity: 3 }] },
      { productId: "pigeon", quantity: 1, selections: [{ groupId: "extras", optionId: "egg", quantity: 2 }] }
    ]
  };
  const post = value => {
    rateLimit.reset();
    return api(pub + "/orders", guest, "POST", value);
  };
  const order = await post(payload);
  assert.equal(order.status, 200);
  assert.equal(order.data.total, 250000);
  for (const patch of [{ toppingIds: [] }, { toppingIds: ["missing"] }, { toppingIds: ["egg", "egg"] }, { name: "" }])
    assert.equal((await save({ ...menu, toppingGroups: [{ ...menu.toppingGroups[0], ...patch }] })).status, 400);
  assert.equal((await save({ ...menu, toppingGroups: [] })).status, 400, "cannot delete a group in use");
  assert.equal(
    (await save({ ...menu, toppings: [menu.toppings[0]] })).status,
    400,
    "group membership prevents deleting a topping"
  );
  const duplicate = structuredClone(menu);
  duplicate.products.find(p => p.id === "rice").groups.push({ id: "second", groupId: "shared-extras" });
  assert.equal((await save(duplicate)).status, 400);
  const wrongKind = structuredClone(menu);
  group(wrongKind, "rice").kind = "size";
  assert.equal((await save(wrongKind)).status, 400);
  const badIds = structuredClone(menu);
  group(badIds, "rice").optionIds = [{ toppingId: "abalone", id: "egg" }];
  assert.equal((await save(badIds)).status, 400, "shared selection IDs cannot collide");
  const oldEditor = structuredClone(menu);
  delete oldEditor.toppingGroups;
  menu = (await save(oldEditor)).data;
  assert.equal(menu.toppingGroups.length, 1);
  menu.toppingGroups[0].name = "Gọi thêm mới";
  menu.toppingGroups[0].toppingIds = ["egg", "abalone"];
  menu.toppings[0].price = 35000;
  menu = (await save(menu)).data;
  for (const productId of ["rice", "pigeon"]) {
    assert.equal(group(menu, productId).name, "Gọi thêm mới");
    assert.deepEqual(
      group(menu, productId).options.map(o => o.name),
      ["Trứng", "Bào ngư"]
    );
  }
  const fresh = await post({ ...payload, menuRevision: menu.revision, token: token() });
  assert.equal(fresh.data.total, 265000);
  const receipt = (await api(pub + "/orders/" + order.data.id, { ...guest, "x-order-token": payload.token })).data;
  assert.equal(receipt.total, 250000);
  assert.equal(receipt.items[0].selections[0].group, "Gọi thêm");
  assert.equal(receipt.items[0].selections[0].price, 30000);
  assert.equal((await post(payload)).data.id, order.data.id);
  menu.toppingGroups[0].toppingIds = ["abalone"];
  menu = (await save(menu)).data;
  assert.equal(group(menu, "pigeon").options.length, 1);
  assert.equal(
    (await post({ ...payload, menuRevision: menu.revision, token: token() })).status,
    400,
    "removed group members cannot be ordered"
  );
  await manager.enabled("food-order", false);
  await manager.enabled("food-order", true);
  menu = (await api(staff + "/menu")).data;
  assert.equal(menu.toppingGroups[0].name, "Gọi thêm mới");
  for (const p of menu.products) p.groups = p.groups.map(({ groupId, optionIds, ...g }) => g);
  menu.toppingGroups = [];
  menu = (await save(menu)).data;
  assert.equal(menu.toppingGroups.length, 0);
  await mongoose.model("food-order:Order").deleteMany({});
};
