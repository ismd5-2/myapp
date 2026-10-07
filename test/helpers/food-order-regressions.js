/** Real anonymous checkout and global homepage behavior in the disposable app_ci DB. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const { ZipFile } = require("yazl");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const example = require("../../services/addons/example");
const pkg = require("../../services/addons/package");
const Addon = require("../../models/Addon");
const UserAddon = require("../../models/UserAddon");
const User = require("../../models/User");
const auth = require("../../services/auth");
const rateLimit = require("../../middleware/rateLimit");

async function install(archive, actor) {
  const parsed = await pkg.inspect(archive);
  const trust = await require("../../services/addons/governance").trustStatus(parsed);
  if (!trust.trusted)
    await require("../../services/addons/governance").approve(parsed, actor, {
      allowNative: Boolean(parsed.manifest.native)
    });
  return manager.install({ archive: archive.toString("base64"), digest: parsed.digest }, actor);
}
async function otherHomepage() {
  const definition = await example.manifest("food-order");
  definition.id = "home-probe";
  definition.native = {
    entry: "host.js",
    homepage: "publicPages",
    routes: [{ prefix: "/share/home-probe", export: "publicPages", public: true }]
  };
  delete definition.display;
  const zip = new ZipFile();
  for (const [name, data] of Object.entries({
    "addon.json": JSON.stringify(definition),
    "server.js": "exports.handle=()=>({});",
    "ui.js": "/* no browser entry */",
    "host.js":
      "module.exports=host=>{const publicPages=host.express.Router();publicPages.get('/',(req,res)=>res.send('ALTERNATE PUBLIC HOMEPAGE'));return {publicPages};};"
  }))
    zip.addBuffer(Buffer.from(data), name);
  const result = new Promise(resolve => {
    const chunks = [];
    zip.outputStream.on("data", c => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  return result;
}
module.exports = async ({ base, authorized, actor }) => {
  const previousRoot = process.env.ADDON_ROOT,
    root = await fs.mkdtemp(path.join(os.tmpdir(), "food-order-"));
  process.env.ADDON_ROOT = root;
  const users = [];
  const realtime = require("../../services/realtime"),
    push = require("../../services/push");
  const originalEmit = realtime.emit,
    originalDeliver = push.deliver;
  const events = [],
    pushes = [];
  realtime.emit = async (channel, event, payload) => {
    if (event === "notification:new") events.push({ channel, payload });
  };
  push.deliver = async userId => {
    pushes.push(String(userId));
  };
  const api = async (url, headers = authorized, method = "GET", body) => {
    const response = await fetch(base + url, {
      headers,
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = await response.json();
    return {
      status: response.status,
      data: data.data,
      message: data.message,
      cookies: response.headers.getSetCookie()
    };
  };
  const baseMenu = "/api/addons/food-order",
    publicMenu = "/share/food-order";
  try {
    rateLimit.reset();
    assert.doesNotMatch(await (await fetch(base + "/")).text(), /data-food-menu/);
    const doc = await install(await example("food-order"), actor),
      directory = manager.directory(doc._id, doc.digest);
    assert.equal(mongoose.models["food-order:Menu"], undefined);
    assert.ok(!Object.keys(require.cache).some(p => p.startsWith(directory + path.sep)));
    assert.equal(doc.homepage, false);
    assert.equal((await fetch(base + publicMenu)).status, 404);
    assert.equal(
      (await api("/api/admin/addons/food-order/homepage", authorized, "POST", { homepage: true })).status,
      409
    );
    await manager.enabled("food-order", true);
    const publicPage = await fetch(base + publicMenu),
      html = await publicPage.text();
    assert.equal(publicPage.status, 200);
    assert.match(html, /Tần 1618/);
    assert.match(html, /0941281618/);
    assert.match(html, /data-food-menu/);
    assert.doesNotMatch(
      await (await fetch(base + "/")).text(),
      /data-food-menu/,
      "enabling an addon alone does not replace the homepage"
    );
    const tokenCookie = publicPage.headers
        .getSetCookie()
        .find(c => c.startsWith("csrf_token="))
        .split(";")[0],
      csrf = decodeURIComponent(tokenCookie.slice(11));
    const guest = { "content-type": "application/json", cookie: tokenCookie, "x-csrf-token": csrf };
    for (const role of ["user", "moderator"]) {
      const user = await User.create({
        name: "Food " + role,
        email: role + "-food@example.invalid",
        passwordHash: "unused-test-hash",
        role
      });
      const session = await auth.createSession(user, { get: () => "", ip: "127.0.0.1" });
      users.push({ user, headers: { authorization: "Bearer " + session.token, "content-type": "application/json" } });
    }
    assert.equal((await api(baseMenu + "/orders", guest)).status, 401);
    assert.equal((await api(baseMenu + "/orders", users[0].headers)).status, 404);
    let menu = (await api(baseMenu + "/menu")).data;
    assert.equal(menu.restaurant.name, "Tần 1618");
    assert.equal(menu.restaurant.phone, "0941281618");
    assert.deepEqual(menu.restaurant.modes, ["dine_in", "takeaway", "delivery"]);
    const payload = {
      menuRevision: menu.revision,
      token: crypto.randomBytes(32).toString("hex"),
      customer: {
        name: "Guest",
        phone: "0900000000",
        mode: "delivery",
        address: "Test delivery address",
        table: "",
        note: "Guest note"
      },
      items: [
        {
          productId: "rice",
          quantity: 2,
          selections: [
            { groupId: "size", optionId: "large" },
            { groupId: "extras", optionId: "egg" }
          ],
          note: "No chili",
          price: 1
        }
      ],
      total: 1,
      status: "completed"
    };
    assert.equal((await api(publicMenu + "/orders", guest, "POST", payload)).status, 409, "demo menu starts paused");
    menu.restaurant.acceptOrders = true;
    assert.equal((await api(baseMenu + "/menu", users[1].headers, "PUT", menu)).status, 403);
    const stale = structuredClone(menu);
    let saved = await api(baseMenu + "/menu", authorized, "PUT", menu);
    assert.equal(saved.status, 200);
    menu = saved.data;
    const outdated = await api(publicMenu + "/orders", guest, "POST", payload);
    assert.equal(outdated.status, 409, "reject stale menu pricing before creating an order");
    payload.menuRevision = menu.revision;
    assert.equal((await api(baseMenu + "/menu", authorized, "PUT", stale)).status, 409);
    const invalid = structuredClone(menu);
    invalid.products[0].price = -1;
    assert.equal((await api(baseMenu + "/menu", authorized, "PUT", invalid)).status, 400);
    assert.equal(
      (
        await fetch(base + publicMenu + "/orders", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        })
      ).status,
      403,
      "guest checkout still requires CSRF"
    );
    const [first, duplicate] = await Promise.all([
      api(publicMenu + "/orders", guest, "POST", payload),
      api(publicMenu + "/orders", guest, "POST", payload)
    ]);
    assert.equal(first.status, 200);
    assert.equal(duplicate.status, 200);
    assert.equal(first.data.id, duplicate.data.id);
    const order = first.data;
    assert.equal(order.status, "new");
    assert.equal(order.subtotal, 180000);
    assert.equal(order.total, 195000);
    assert.equal(order.deliveryFee, 15000);
    assert.equal(order.items[0].unitPrice, 90000);
    assert.equal(await mongoose.model("food-order:Order").countDocuments(), 1, "parallel retry creates only one order");
    const raw = await mongoose.model("food-order:Order").findById(order.id).lean();
    assert.notEqual(raw.keyHash, payload.token);
    assert.equal(raw.token, undefined);
    assert.equal(
      (
        await api(publicMenu + "/orders", guest, "POST", {
          ...payload,
          customer: { ...payload.customer, name: "Changed" }
        })
      ).status,
      409
    );
    assert.equal((await api(publicMenu + "/orders/" + order.id, guest)).status, 404);
    assert.equal(
      (await api(publicMenu + "/orders/" + order.id, { ...guest, "x-order-token": "f".repeat(64) })).status,
      404
    );
    const receipt = (await api(publicMenu + "/orders/" + order.id, { ...guest, "x-order-token": payload.token })).data;
    assert.equal(receipt.id, order.id);
    assert.equal(receipt.keyHash, undefined);
    assert.equal(receipt.requestHash, undefined);
    const badOptions = structuredClone(payload);
    badOptions.token = crypto.randomBytes(32).toString("hex");
    badOptions.items[0].selections = [];
    assert.equal((await api(publicMenu + "/orders", guest, "POST", badOptions)).status, 400);
    const unknown = structuredClone(badOptions);
    unknown.items[0].productId = "other";
    assert.equal((await api(publicMenu + "/orders", guest, "POST", unknown)).status, 409);
    const dine = structuredClone(payload);
    dine.token = crypto.randomBytes(32).toString("hex");
    dine.customer = { name: "At table", mode: "dine_in", table: "7" };
    assert.equal((await api(publicMenu + "/orders", guest, "POST", dine)).data.deliveryFee, 0);
    const takeaway = structuredClone(payload);
    takeaway.token = crypto.randomBytes(32).toString("hex");
    takeaway.customer = { name: "Takeaway", phone: "0900000000", mode: "takeaway" };
    assert.equal((await api(publicMenu + "/orders", guest, "POST", takeaway)).data.total, 180000);
    assert.equal(
      (await api(baseMenu + "/orders", users[1].headers)).data.total,
      3,
      "Moderator can see the staff queue"
    );
    assert.equal(
      (await api(baseMenu + `/orders/${order.id}/status`, authorized, "POST", { from: "new", status: "completed" }))
        .status,
      400
    );
    for (const [from, status] of [
      ["new", "confirmed"],
      ["confirmed", "preparing"],
      ["preparing", "ready"],
      ["ready", "shipping"],
      ["shipping", "delivered"],
      ["delivered", "completed"]
    ])
      assert.equal(
        (await api(baseMenu + `/orders/${order.id}/status`, users[1].headers, "POST", { from, status })).status,
        200
      );
    assert.equal(
      (await api(baseMenu + `/orders/${order.id}/status`, authorized, "POST", { from: "new", status: "confirmed" }))
        .status,
      409
    );
    assert.equal(
      (await api(publicMenu + "/orders/" + order.id, { ...guest, "x-order-token": payload.token })).data.status,
      "completed"
    );
    assert.equal(
      (await api("/api/admin/addons/food-order/homepage", users[1].headers, "POST", { homepage: true })).status,
      403
    );
    await UserAddon.create({ user: users[0].user._id, addon: "food-order", enabled: false });
    assert.equal(
      (await api("/api/admin/addons/food-order/homepage", authorized, "POST", { homepage: true })).status,
      200
    );
    for (const headers of [guest, authorized, users[0].headers])
      assert.match(
        await (await fetch(base + "/", { headers })).text(),
        /data-food-menu/,
        "homepage is global, independent of account and personal addon preference"
      );
    const alternate = await install(await otherHomepage(), actor);
    await manager.enabled(alternate._id, true);
    await manager.homepage(alternate._id, true);
    assert.equal((await Addon.findById("food-order")).homepage, false);
    assert.equal(await (await fetch(base + "/")).text(), "ALTERNATE PUBLIC HOMEPAGE");
    await manager.homepage("food-order", true);
    assert.equal((await Addon.findById("home-probe")).homepage, false);
    await native.stop();
    await native.init();
    assert.match(await (await fetch(base + "/")).text(), /data-food-menu/, "homepage survives restart");
    await manager.enabled("food-order", false);
    assert.ok(!mongoose.models["food-order:Order"]);
    assert.equal((await fetch(base + publicMenu)).status, 404);
    assert.equal((await fetch(base + "/api/addons/food-order/assets/assets/menu.css")).status, 404);
    assert.doesNotMatch(await (await fetch(base + "/")).text(), /data-food-menu/);
    await manager.enabled("food-order", true);
    assert.match(await (await fetch(base + "/")).text(), /data-food-menu/);
    assert.equal((await api(publicMenu + "/orders", guest, "POST", payload)).data.id, order.id);
    await manager.enabled("food-order", false);
    await manager.uninstall("food-order", { confirmation: "food-order" });
    await assert.rejects(fs.access(directory));
    assert.doesNotMatch(await (await fetch(base + "/")).text(), /data-food-menu/);
    await install(await example("food-order"), actor);
    await manager.enabled("food-order", true);
    assert.equal((await manager.get("food-order")).homepage, false);
    assert.equal(
      (await api(baseMenu + "/menu")).data.restaurant.acceptOrders,
      true,
      "saved menu retained across reinstall"
    );
    assert.equal((await api(baseMenu + "/orders")).data.total, 3);
    await manager.enabled("food-order", false);
    await manager.uninstall("food-order", { confirmation: "food-order", deleteData: true });
    await install(await example("food-order"), actor);
    await manager.enabled("food-order", true);
    assert.equal((await api(baseMenu + "/orders")).data.total, 0);
    assert.equal((await api(baseMenu + "/menu")).data.restaurant.acceptOrders, false);
    await require("./food-order-quantity-regressions")({
      api,
      authorized,
      guest,
      actor,
      moderator: users[1].user,
      regular: users[0].user,
      events,
      pushes
    });
    await require("./food-order-business-regressions")({
      api,
      authorized,
      guest,
      actor,
      moderator: users[1],
      regular: users[0]
    });
    await require("./food-order-checkout-regressions")({
      api,
      authorized,
      guest,
      base,
      moderator: users[1],
      regular: users[0]
    });
    await require("./food-order-shared-toppings-regressions")({ api, authorized, guest, moderator: users[1] });
    await require("./food-order-shared-groups-regressions")({ api, authorized, guest });
    await require("./food-order-menu-size-regressions")({ api, authorized, guest });
    rateLimit.reset();
    for (let i = 0; i < 12; i++) assert.equal((await api(publicMenu + "/orders", guest, "POST", {})).status, 400);
    assert.equal(
      (await api(publicMenu + "/orders", guest, "POST", {})).status,
      429,
      "anonymous checkout is rate-limited"
    );
  } finally {
    await native.stop();
    realtime.emit = originalEmit;
    push.deliver = originalDeliver;
    await require("../../models/Notification").deleteMany({ type: "food-order" });
    for (const id of ["food-order", "home-probe"]) await Addon.deleteOne({ _id: id });
    await UserAddon.deleteMany({ addon: "food-order" });
    for (const { user } of users) await User.deleteOne({ _id: user._id });
    if (previousRoot === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = previousRoot;
    await fs.rm(root, { recursive: true, force: true });
    rateLimit.reset();
  }
};
