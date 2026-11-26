const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("services/systemTasks.js", "utf8");
const server = fs.readFileSync("server.js", "utf8");

test("legacy facade exports remain and are still wired into the server", () => {
  for (const method of ["start", "run", "snapshot", "history", "recoverExpired", "subscribe", "notify"])
    assert.match(source, new RegExp("\\b" + method + "\\b"));
  assert.match(server, /services\.systemTasks\.init\(\)/);
  assert.match(server, /services\.tasks\.init\(/);
});

test("expired SystemTask leases become unknown and are not falsely marked failed or 100 percent", () => {
  assert.match(source, /transition\(item\._id, "unknown"/);
  assert.match(source, /clearLease: true/);
  assert.doesNotMatch(source, /status: "failed",\s*progress: 100,\s*message: "worker_lease_expired"/);
});
