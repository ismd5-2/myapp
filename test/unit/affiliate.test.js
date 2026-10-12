const test = require("node:test"),
  assert = require("node:assert/strict"),
  service = require("../../services/affiliate");
test("affiliate policy validates integer VND and exact basis points", () => {
  assert.deepEqual(service.policyInput({ revision: 0, enabled: false, windowDays: 30 }, true), {
    enabled: false,
    windowDays: 30
  });
  for (const x of [
    { revision: -1, mode: "off", value: 0 },
    { revision: 0, mode: "percent", value: 10001 },
    { revision: 0, mode: "fixed", value: 1.5 },
    { revision: 0, mode: "percent", value: 0 },
    { revision: 0, mode: "off", value: 2 }
  ])
    assert.throws(() => service.policyInput(x), { statusCode: 400 });
  assert.throws(() => service.policyInput({ revision: 0, enabled: true, windowDays: 0 }, true), { statusCode: 400 });
});
test("affiliate arithmetic floors exactly and caps commission at paid line value", () => {
  assert.equal(service.amount({ subtotal: 999999999999, quantity: 1 }, { mode: "percent", value: 3333 }), 333299999999);
  assert.equal(service.amount({ subtotal: 101, quantity: 3 }, { mode: "percent", value: 1000 }), 10);
  assert.equal(service.amount({ subtotal: 101, quantity: 3 }, { mode: "fixed", value: 50 }), 101);
  assert.equal(service.amount({ subtotal: 101, quantity: 1 }, null), 0);
});
test("affiliate managed translations preserve all variables", () => {
  const vi = require("../../locales/vi.json").affiliate,
    en = require("../../locales/en.json").affiliate;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const k of Object.keys(vi))
    assert.deepEqual(
      [...vi[k].matchAll(/{{([^}]+)}}/g)].map(m => m[1]).sort(),
      [...en[k].matchAll(/{{([^}]+)}}/g)].map(m => m[1]).sort()
    );
  const p = require("../../services/permissionEngine");
  assert.equal(p.forRequest({ originalUrl: "/api/admin/affiliate/policies", method: "GET" }), "affiliate.read");
  assert.equal(
    p.forRequest({ originalUrl: "/api/admin/affiliate/commissions/id/decision", method: "POST" }),
    "affiliate.write"
  );
});
