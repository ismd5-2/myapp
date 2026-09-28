const test = require("node:test");
const assert = require("node:assert/strict");

let createApp;
try {
  createApp = require("../../app");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
}

test(
  "Express app can be created when runtime dependencies are installed",
  { skip: !createApp && "runtime dependencies are not installed in this environment" },
  () => {
    const app = createApp();
    assert.equal(typeof app, "function");
    assert.equal(typeof app.listen, "function");
  }
);
