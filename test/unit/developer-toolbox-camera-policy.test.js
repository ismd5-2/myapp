"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const securityHeaders = require("../../middleware/securityHeaders");

function policy(path) {
  const headers = new Map();
  const response = {
    locals: {},
    set(name, value) {
      if (typeof name === "string") headers.set(name.toLowerCase(), value);
      else for (const [key, data] of Object.entries(name)) headers.set(key.toLowerCase(), data);
      return this;
    }
  };
  let invoked = false;
  securityHeaders({ path }, response, () => {
    invoked = true;
  });
  assert.equal(invoked, true);
  return headers.get("permissions-policy");
}

test("only the authenticated Toolbox page may request same-origin camera and microphone", () => {
  for (const path of ["/addons/developer-toolbox", "/addons/developer-toolbox/"]) {
    assert.equal(policy(path), "camera=(self), microphone=(self), geolocation=()");
  }
  for (const path of [
    "/",
    "/addons",
    "/addons/examples",
    "/addons/other-toolbox",
    "/addons/developer-toolbox-evil",
    "/addons/developer-toolbox/camera",
    "/api/addons/developer-toolbox/assets/assets/workbench.js",
    "/admin",
    "/auth/login"
  ]) {
    assert.equal(policy(path), "camera=(), microphone=(), geolocation=()", path);
  }
});
