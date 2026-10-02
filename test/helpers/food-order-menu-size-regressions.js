const assert = require("node:assert/strict");

module.exports = async ({ api, authorized, guest }) => {
  const endpoint = "/api/addons/food-order/menu";
  const original = (await api(endpoint)).data;
  const image = "data:image/jpeg;base64," + "A".repeat(190000);
  const products = Array.from({ length: 28 }, (_, index) => ({
    ...original.products[0],
    id: "photo-dish-" + index,
    name: "Món có ảnh " + index,
    image,
    groups: []
  }));
  const large = { ...original, products };
  assert.ok(Buffer.byteLength(JSON.stringify(large)) > 4 * 1024 * 1024);
  const saved = await api(endpoint, authorized, "PUT", large);
  assert.equal(saved.status, 200, saved.message);
  assert.equal(saved.data.products.length, 28);
  assert.equal(saved.data.products[27].image, image);
  const publicMenu = await api("/share/food-order/menu", guest);
  assert.equal(publicMenu.status, 200);
  assert.equal(publicMenu.data.products[27].image, image);

  const tooLarge = {
    ...saved.data,
    products: Array.from({ length: 70 }, (_, index) => ({ ...products[0], id: "oversized-" + index }))
  };
  assert.ok(Buffer.byteLength(JSON.stringify(tooLarge)) > 12 * 1024 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(tooLarge)) < 16 * 1024 * 1024);
  const rejected = await api(endpoint, authorized, "PUT", tooLarge);
  assert.equal(rejected.status, 413);
  assert.match(rejected.message, /12 MiB/);
  const unchanged = await api(endpoint);
  assert.equal(unchanged.data.revision, saved.data.revision);
  assert.equal(unchanged.data.products.length, 28, "a rejected save keeps the previously published menu");
  const restored = await api(endpoint, authorized, "PUT", { ...original, revision: saved.data.revision });
  assert.equal(restored.status, 200, restored.message);
};
