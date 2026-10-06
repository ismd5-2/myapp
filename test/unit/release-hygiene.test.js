const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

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

test("release hygiene validates tracked modes and the locked dependency graph", () => {
  const result = spawnSync(process.execPath, ["scripts/release-hygiene.js"], {
    cwd: root,
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Tracked source permissions match Git index/);
  assert.match(result.stdout, /package-lock dependency graph matches package\.json/);
  assert.match(result.stdout, /Docker build context excludes host node_modules/);
  assert.match(result.stdout, /\.well-known remains outside Git release scope/);
});
