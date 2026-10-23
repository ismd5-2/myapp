const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const contract = require("../../services/androidAutomationContract");

const requestId = crypto.randomUUID();
const snapshotId = crypto.randomUUID();
const snapshot = {
  snapshotId,
  elements: [
    {
      id: "e1",
      bounds: [0, 0, 40, 40],
      text: "Details",
      resourceId: "abc.xyz:id/details",
      clickable: true,
      enabled: true
    },
    { id: "e2", bounds: [40, 0, 80, 40], text: "Active", resourceId: "abc.xyz:id/state", enabled: true },
    {
      id: "e3",
      bounds: [0, 40, 40, 80],
      text: "supersecret",
      resourceId: "abc.xyz:id/password",
      password: true,
      clickable: true,
      enabled: true
    },
    {
      id: "e4",
      bounds: [0, 80, 40, 100],
      text: "Details",
      resourceId: "abc.xyz:id/details_two",
      clickable: true,
      enabled: true
    }
  ]
};

test("S1 enumerates only supported, versioned Android operations", () => {
  const registry = contract.capabilities();
  assert.equal(registry.version, 1);
  assert(registry.available.some(cap => cap.operation === "ui.inspect" && cap.scope === "ui.read"));
  assert(registry.planned.includes("app.launch"));
  assert(!registry.available.some(cap => cap.operation === "app.launch"));
  registry.available[0].args.push("injected");
  assert(!contract.capabilities().available[0].args.includes("injected"));
});

test("S1 translates only existing strict protocol commands", () => {
  assert.deepEqual(contract.commandFor("ui.tap", { x: 10, y: 50 }, requestId), {
    requestId,
    name: "tap",
    args: { x: 10, y: 50 }
  });
  assert.equal(contract.commandFor("ui.inspect", {}, requestId).name, "inspect");
  assert.equal(contract.commandFor("ui.typeText", { text: "Tiếng Việt 👋" }, requestId).args.text, "Tiếng Việt 👋");
  for (const op of ["shell", "app.launch", "http.send", "__proto__", "constructor", "ui.waitFor"])
    assert.throws(() => contract.commandFor(op, {}, requestId), /ANDROID_AUTOMATION_UNSUPPORTED_OPERATION/);
  assert.throws(() => contract.commandFor("ui.tap", { x: 1, y: 2, command: "sh" }, requestId), /INVALID_ARGS/);
  assert.throws(() => contract.commandFor("ui.tap", { x: -1, y: 2 }, requestId));
  assert.throws(() => contract.commandFor("ui.tap", { x: 1, y: 2 }, "invalid"));
  assert.throws(() => contract.commandFor("ui.typeText", { text: "a".repeat(4001) }, requestId));
});

test("S1 resolves selector to snapshot-bound tap and reads sanitized text", () => {
  assert.equal(contract.readText(snapshot, { resourceId: "abc.xyz:id/state" }), "Active");
  assert.equal(contract.readText(snapshot, { text: "Act", match: "contains" }), "Active");
  assert.deepEqual(contract.tapFromSnapshot(snapshot, { resourceId: "abc.xyz:id/details" }, requestId), {
    requestId,
    name: "tap_element",
    args: { snapshotId, elementId: "e1" }
  });
  assert.throws(() => contract.readText(snapshot, { resourceId: "abc.xyz:id/password" }), /ELEMENT_NOT_FOUND/);
  assert.throws(() => contract.readText(snapshot, { text: "supersecret" }), /ELEMENT_NOT_FOUND/);
  assert.throws(() => contract.readText(snapshot, { text: "Details" }), /AMBIGUOUS_ELEMENT/);
  assert.equal(contract.locateElement(snapshot, { text: "Details", occurrence: 1 }).element.id, "e4");
  assert.throws(() => contract.readText(snapshot, {}), /SELECTOR_REQUIRED/);
  assert.throws(() => contract.readText(snapshot, { text: ".*", match: "regex" }), /INVALID_SELECTOR/);
  assert.throws(() => contract.readText(snapshot, { text: "Active", unknown: true }), /INVALID_ARGS/);
});

test("S1 fails closed for disabled controls and invalid hierarchy", () => {
  const disabled = {
    snapshotId,
    elements: [{ id: "e1", bounds: [0, 0, 5, 5], text: "Go", clickable: true, enabled: false }]
  };
  assert.throws(() => contract.tapFromSnapshot(disabled, { text: "Go" }), /ELEMENT_NOT_FOUND/);
  assert.throws(() => contract.tapFromSnapshot({ ...snapshot, snapshotId: "stale" }, { text: "Active" }));
  assert.throws(() =>
    contract.locateElement({ ...snapshot, elements: [{ id: "e1", bounds: [-1, 0, 1, 1] }] }, { text: "X" })
  );
  assert.throws(() => contract.locateElement(snapshot, { text: "Details", occurrence: -1 }), /INVALID_SELECTOR/);
});

test("OCR capability is ready with screen.read and no arbitrary arguments", () => {
  const registry = contract.capabilities();
  assert(registry.available.some(item => item.operation === "screen.ocr" && item.scope === "screen.read"));
  assert(!registry.planned.includes("screen.ocr"));
  assert.equal(contract.commandFor("screen.ocr", {}, requestId).name, "ocr");
  assert.throws(() => contract.commandFor("screen.ocr", { url: "https://other.test" }, requestId), /INVALID_ARGS/);
});
