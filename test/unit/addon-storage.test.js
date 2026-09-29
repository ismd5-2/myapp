const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Docker image and Compose keep addon-data writable for the non-root app user", () => {
  const dockerfile = read("Dockerfile");
  const compose = read("docker-compose.yml");

  assert.match(dockerfile, /addon-data\/staging addon-data\/packages addon-data\/backups/);
  assert.match(dockerfile, /chown -R node:node \/app/);
  assert.match(dockerfile, /USER node/);

  assert.match(compose, /addon-permissions:/);
  assert.match(compose, /user: "0:0"/);
  assert.match(compose, /chown -R node:node \/app\/addon-data/);
  assert.match(compose, /addons_data:\/app\/addon-data/);
  assert.match(compose, /addon-permissions:\s*\n\s*condition: service_completed_successfully/);
  assert.match(compose, /ADDON_ROOT: \/app\/addon-data/);
});

test("addon manager converts filesystem permission failures into a clear service error", () => {
  const manager = read("services/addons/manager.js");
  const vi = JSON.parse(read("locales/vi.json"));
  const en = JSON.parse(read("locales/en.json"));

  assert.match(manager, /\["EACCES", "EPERM", "EROFS", "ENOSPC"\]/);
  assert.match(manager, /addons\.storage_unavailable/);
  assert.match(manager, /storage\(\(\) => fs\.mkdir\(temp/);
  assert.match(vi.addons.storage_unavailable, /volume addon-data/i);
  assert.match(en.addons.storage_unavailable, /addon-data volume/i);
});
