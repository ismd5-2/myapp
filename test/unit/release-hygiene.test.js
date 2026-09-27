const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

test("release ships only the canonical legacy frontend tree", () => {
  assert.equal(fs.existsSync(path.join(root, "views/themes/default/container.ejs")), true);
  assert.equal(fs.existsSync(path.join(root, "public/js/scripts.js")), true);
  assert.equal(fs.existsSync(path.join(root, "views/pages")), false);
  assert.equal(fs.existsSync(path.join(root, "public/assets/js")), false);
});

test("example Mongo URI matches the compose service name", () => {
  const env = fs.readFileSync(path.join(root, ".env.example"), "utf8");
  const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8");
  assert.match(compose, /^\s{2}mongodb:\s*$/m);
  assert.match(env, /^MONGO_URI=mongodb:\/\/mongodb:27017\/app$/m);
  assert.match(compose, /MONGO_URI: \$\{MONGO_URI:/);
});
