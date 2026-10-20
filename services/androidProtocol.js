const crypto = require("crypto");
const AppError = require("./appError");
const idPattern = /^[a-f0-9]{24}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function invalid() {
  throw new AppError(400, "android_agent.invalid");
}
function deviceId(value) {
  if (typeof value !== "string" || !idPattern.test(value)) invalid();
  return value;
}
function command(input = {}) {
  if (!uuidPattern.test(input.requestId || "")) invalid();
  const a = input.args || {},
    name = input.name;
  let args = {};
  const coord = key => {
    if (!Number.isInteger(a[key]) || a[key] < 0 || a[key] > 12000) invalid();
    return a[key];
  };
  if (["inspect", "capture", "back", "home", "recent"].includes(name)) args = {};
  else if (name === "tap") args = { x: coord("x"), y: coord("y") };
  else if (name === "tap_element") {
    if (!uuidPattern.test(a.snapshotId || "") || !/^e\d{1,5}$/.test(a.elementId || "")) invalid();
    args = { snapshotId: a.snapshotId, elementId: a.elementId };
  } else if (name === "swipe") {
    const durationMs = a.durationMs ?? 350;
    if (!Number.isInteger(durationMs) || durationMs < 100 || durationMs > 3000) invalid();
    args = { x1: coord("x1"), y1: coord("y1"), x2: coord("x2"), y2: coord("y2"), durationMs };
  } else if (name === "text") {
    if (typeof a.text !== "string" || !a.text.length || a.text.length > 4000 || a.text.includes("\0")) invalid();
    args = { text: a.text };
  } else invalid();
  return { requestId: input.requestId, name, args };
}
function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function digest(cmd) {
  return hash(JSON.stringify([cmd.name, cmd.args]));
}
function frame(input) {
  if (!input || typeof input.jpeg !== "string" || input.jpeg.length > 90000 || !/^[A-Za-z0-9+/]+=*$/.test(input.jpeg))
    invalid();
  for (const key of ["width", "height", "screenWidth", "screenHeight"]) {
    if (!Number.isInteger(input[key]) || input[key] < 1 || input[key] > 12000) invalid();
  }
  return {
    jpeg: input.jpeg,
    width: input.width,
    height: input.height,
    screenWidth: input.screenWidth,
    screenHeight: input.screenHeight,
    at: Date.now()
  };
}
function snapshot(input) {
  if (
    !input ||
    !uuidPattern.test(input.snapshotId || "") ||
    !Array.isArray(input.elements) ||
    input.elements.length > 2500
  )
    invalid();
  if (JSON.stringify(input).length > 850000) invalid();
  return {
    snapshotId: input.snapshotId,
    timestampMs: input.timestampMs,
    count: input.elements.length,
    elements: input.elements.map(e => {
      if (
        !/^e\d{1,5}$/.test(e.id || "") ||
        !Array.isArray(e.bounds) ||
        e.bounds.length !== 4 ||
        e.bounds.some(n => !Number.isInteger(n) || n < 0 || n > 12000)
      )
        invalid();
      return {
        id: e.id,
        parentId: String(e.parentId || "").slice(0, 8),
        text: e.password ? "" : String(e.text || "").slice(0, 1000),
        resourceId: String(e.resourceId || "").slice(0, 300),
        contentDescription: e.password ? "" : String(e.contentDescription || "").slice(0, 500),
        class: String(e.class || "").slice(0, 200),
        bounds: e.bounds,
        clickable: e.clickable === true,
        enabled: e.enabled === true,
        password: e.password === true
      };
    })
  };
}
module.exports = { deviceId, command, hash, digest, frame, snapshot };
