const crypto = require("crypto");
const net = require("node:net");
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
  if (
    [
      "inspect",
      "capture",
      "ocr",
      "back",
      "home",
      "recent",
      "network_stop",
      "record_begin",
      "record_pause",
      "record_resume",
      "record_stop",
      "record_cancel",
      "automation_begin",
      "automation_end",
      "automation_renew"
    ].includes(name)
  )
    args = {};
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
  } else if (["app_diagnose", "app_launch"].includes(name)) {
    args = { packageName: packageName(a.packageName) };
  } else invalid();
  if (name.startsWith("record_") || input.recordId !== undefined) {
    if (typeof input.recordId !== "string" || !uuidPattern.test(input.recordId)) invalid();
    return { requestId: input.requestId, name, args, recordId: input.recordId };
  }
  return { requestId: input.requestId, name, args };
}
function packageName(value) {
  if (
    typeof value !== "string" ||
    value.length > 180 ||
    !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(value)
  )
    invalid();
  return value;
}
function diagnostics(input) {
  if (
    !input ||
    typeof input !== "object" ||
    typeof input.running !== "boolean" ||
    typeof input.log !== "string" ||
    input.log.length > 8500
  )
    invalid();
  return { packageName: packageName(input.packageName), running: input.running, log: input.log };
}
function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function digest(cmd) {
  return hash(JSON.stringify(cmd.recordId ? [cmd.name, cmd.args, cmd.recordId] : [cmd.name, cmd.args]));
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
function ocr(input) {
  if (
    !input ||
    typeof input.text !== "string" ||
    input.text.length > 12000 ||
    !Number.isInteger(input.screenWidth) ||
    !Number.isInteger(input.screenHeight) ||
    input.screenWidth < 1 ||
    input.screenWidth > 12000 ||
    input.screenHeight < 1 ||
    input.screenHeight > 12000 ||
    !Array.isArray(input.lines) ||
    input.lines.length > 160 ||
    typeof input.truncated !== "boolean" ||
    JSON.stringify(input).length > 90000
  )
    invalid();
  const lines = input.lines.map(item => {
    if (
      !item ||
      typeof item.text !== "string" ||
      item.text.length > 500 ||
      !Array.isArray(item.bounds) ||
      item.bounds.length !== 4 ||
      item.bounds.some(n => !Number.isInteger(n) || n < 0 || n > 12000) ||
      item.bounds[0] > item.bounds[2] ||
      item.bounds[1] > item.bounds[3] ||
      item.bounds[2] > input.screenWidth ||
      item.bounds[3] > input.screenHeight
    )
      invalid();
    return { text: item.text, bounds: [...item.bounds] };
  });
  return {
    text: input.text,
    lines,
    screenWidth: input.screenWidth,
    screenHeight: input.screenHeight,
    truncated: input.truncated
  };
}
function network(input) {
  if (
    !input ||
    !uuidPattern.test(input.sessionId || "") ||
    !Number.isSafeInteger(input.seq) ||
    input.seq < 1 ||
    !["running", "stopped", "failed"].includes(input.state) ||
    !Array.isArray(input.flows) ||
    input.flows.length > 40 ||
    JSON.stringify(input).length > 50000
  )
    invalid();
  const pkg = value =>
    typeof value === "string" && value.length <= 255 && /^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(value);
  const packages = input.packageNames || [input.packageName];
  if (
    !Array.isArray(packages) ||
    !packages.length ||
    packages.length > 50 ||
    packages.some(p => !pkg(p)) ||
    input.packageName !== (packages.length === 1 ? packages[0] : "")
  )
    invalid();
  const flows = input.flows.map(f => {
    if (
      !f ||
      !uuidPattern.test(f.flowId || "") ||
      f.packageName !== input.packageName ||
      typeof f.ip !== "string" ||
      !net.isIP(f.ip) ||
      !Number.isInteger(f.port) ||
      f.port < 1 ||
      f.port > 65535 ||
      !["TCP", "UDP"].includes(f.transport) ||
      !["connecting", "open", "closed", "connection_error"].includes(f.state) ||
      !["not_observed", "client_hello", "server_hello"].includes(f.handshake) ||
      !["", "sni", "dns"].includes(f.hostnameSource) ||
      typeof f.hostname !== "string" ||
      (f.hostname !== "" && !/^[a-zA-Z0-9_.-]{1,253}$/.test(f.hostname)) ||
      !["", "TLS1.0", "TLS1.1", "TLS1.2", "TLS1.3"].includes(f.tlsOffered) ||
      !["", "TLS1.0", "TLS1.1", "TLS1.2", "TLS1.3"].includes(f.tlsSelected) ||
      (f.requestId !== "" && !uuidPattern.test(f.requestId || ""))
    )
      invalid();
    for (const key of ["sentBytes", "receivedBytes", "startedAt", "updatedAt"])
      if (!Number.isSafeInteger(f[key]) || f[key] < 0 || f[key] > 1e15) invalid();
    return {
      packageNames: packages,
      ...Object.fromEntries(
        [
          "flowId",
          "packageName",
          "ip",
          "port",
          "transport",
          "state",
          "handshake",
          "hostname",
          "hostnameSource",
          "tlsOffered",
          "tlsSelected",
          "requestId",
          "sentBytes",
          "receivedBytes",
          "startedAt",
          "updatedAt"
        ].map(k => [k, f[k]])
      )
    };
  });
  return {
    sessionId: input.sessionId,
    seq: input.seq,
    state: input.state,
    packageName: input.packageName,
    packageNames: packages,
    pcapFull: input.pcapFull === true,
    flowLimit: input.flowLimit === true,
    flows
  };
}
module.exports = { deviceId, command, hash, digest, frame, snapshot, ocr, network, diagnostics };
