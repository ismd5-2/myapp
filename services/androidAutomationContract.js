"use strict";

const crypto = require("node:crypto");
const protocol = require("./androidProtocol");

// Declarative script API: no authentication, execution, or device access here.
// All commands still pass through the current audited device command service.
const VERSION = 1;
const ENTRIES = Object.freeze({
  "ui.inspect": { command: "inspect", scope: "ui.read", args: [] },
  "screen.capture": { command: "capture", scope: "screen.read", args: [] },
  "screen.ocr": { command: "ocr", scope: "screen.read", args: [] },
  "ui.tap": { command: "tap", scope: "ui.control", args: ["x", "y"] },
  "ui.tapElement": { command: "tap_element", scope: "ui.control", args: ["snapshotId", "elementId"] },
  "ui.swipe": { command: "swipe", scope: "ui.control", args: ["x1", "y1", "x2", "y2", "durationMs"] },
  "ui.typeText": { command: "text", scope: "ui.input", args: ["text"] },
  "navigation.back": { command: "back", scope: "ui.control", args: [] },
  "navigation.home": { command: "home", scope: "ui.control", args: [] },
  "navigation.recent": { command: "recent", scope: "ui.control", args: [] },
  "network.stop": { command: "network_stop", scope: "network.manage", args: [] }
});
const PLANNED = Object.freeze([
  "app.isForeground",
  "app.launch",
  "app.ensureForeground",
  "ui.waitFor",
  "ui.scrollIntoView",
  "network.getFlows",
  "http.send",
  "script.sleep"
]);

function fail(reason) {
  const error = new Error("ANDROID_AUTOMATION_" + reason);
  error.code = "ANDROID_AUTOMATION_" + reason;
  throw error;
}
function plainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}
function keysOnly(value, allowed) {
  if (!plainObject(value) || Object.keys(value).some(key => !allowed.includes(key))) fail("INVALID_ARGS");
}
function capabilities() {
  return {
    version: VERSION,
    available: Object.entries(ENTRIES).map(([operation, def]) => ({
      operation,
      scope: def.scope,
      args: [...def.args]
    })),
    planned: [...PLANNED]
  };
}
function commandFor(operation, args = {}, requestId = crypto.randomUUID()) {
  if (typeof operation !== "string" || !Object.hasOwn(ENTRIES, operation)) fail("UNSUPPORTED_OPERATION");
  const def = ENTRIES[operation];
  keysOnly(args, def.args);
  // The existing protocol bounds coordinates, text, and snapshot identities.
  return protocol.command({ requestId, name: def.command, args });
}
const SELECTOR_FIELDS = Object.freeze(["resourceId", "text", "contentDescription", "class"]);
const SELECTOR_KEYS = Object.freeze([...SELECTOR_FIELDS, "match", "enabled", "clickable", "occurrence"]);
function validateSelector(selector) {
  keysOnly(selector, SELECTOR_KEYS);
  const supplied = SELECTOR_FIELDS.filter(key => Object.hasOwn(selector, key));
  if (!supplied.length) fail("SELECTOR_REQUIRED");
  for (const key of supplied) {
    if (
      typeof selector[key] !== "string" ||
      !selector[key].length ||
      selector[key].length > 300 ||
      selector[key].includes("\0")
    )
      fail("INVALID_SELECTOR");
  }
  if (selector.match !== undefined && !["exact", "contains"].includes(selector.match)) fail("INVALID_SELECTOR");
  for (const key of ["enabled", "clickable"]) {
    if (selector[key] !== undefined && typeof selector[key] !== "boolean") fail("INVALID_SELECTOR");
  }
  if (
    selector.occurrence !== undefined &&
    (!Number.isInteger(selector.occurrence) || selector.occurrence < 0 || selector.occurrence > 2499)
  )
    fail("INVALID_SELECTOR");
  return supplied;
}
// Never expose password nodes or unvalidated raw snapshot attributes to scripts.
function locateElement(snapshot, selector) {
  const fields = validateSelector(selector);
  const safe = protocol.snapshot(snapshot);
  const matches = safe.elements.filter(element => {
    if (element.password) return false;
    if (selector.enabled !== undefined && element.enabled !== selector.enabled) return false;
    if (selector.clickable !== undefined && element.clickable !== selector.clickable) return false;
    return fields.every(key =>
      selector.match === "contains" ? element[key].includes(selector[key]) : element[key] === selector[key]
    );
  });
  if (!matches.length) fail("ELEMENT_NOT_FOUND");
  if (selector.occurrence === undefined && matches.length !== 1) fail("AMBIGUOUS_ELEMENT");
  const element = matches[selector.occurrence ?? 0];
  if (!element) fail("ELEMENT_NOT_FOUND");
  return { snapshotId: safe.snapshotId, element };
}
function readText(snapshot, selector) {
  const { element } = locateElement(snapshot, selector);
  if (!element.text) fail("TEXT_UNAVAILABLE");
  return element.text;
}
function tapFromSnapshot(snapshot, selector, requestId = crypto.randomUUID()) {
  const { snapshotId, element } = locateElement(snapshot, { ...selector, clickable: true, enabled: true });
  return commandFor("ui.tapElement", { snapshotId, elementId: element.id }, requestId);
}
module.exports = { VERSION, capabilities, commandFor, locateElement, readText, tapFromSnapshot };
