const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const p = require("../../services/androidProtocol");
const requestId = crypto.randomUUID();
test("Admin script lock lifecycle commands are recognized but cannot accept args", () => {
  for (const name of ["automation_begin", "automation_renew", "automation_end"]) {
    const result = p.command({ requestId, name, args: { extra: "ignored" } });
    assert.deepEqual(result, { requestId, name, args: {} });
  }
});
test("record lifecycle and command receipts are scoped to the recording", () => {
  const recordId = crypto.randomUUID();
  for (const name of ["record_begin", "record_pause", "record_resume", "record_stop", "record_cancel"]) {
    for (const bad of [undefined, "", 42, "short", [recordId]])
      assert.throws(() => p.command({ name, requestId, recordId: bad }));
    assert.deepEqual(p.command({ name, requestId, recordId, args: { video: true, text: "secret" } }), {
      requestId,
      name,
      recordId,
      args: {}
    });
  }
  const tap = { requestId, name: "tap", args: { x: 25, y: 20 } };
  const digest = p.digest(p.command({ ...tap, recordId }));
  assert.notEqual(digest, p.digest(p.command(tap)));
  assert.notEqual(digest, p.digest(p.command({ ...tap, recordId: crypto.randomUUID() })));
});
test("Android commands reject shell execution, malformed identities and unsafe coordinates", () => {
  for (const name of ["shell", "exec", "launch", "", null]) assert.throws(() => p.command({ requestId, name }));
  for (const x of [-1, 12001, 0.5, "12", NaN])
    assert.throws(() => p.command({ requestId, name: "tap", args: { x, y: 2 } }));
  assert.throws(() => p.command({ requestId: "x", name: "home" }));
  assert.throws(() => p.deviceId("../test"));
});
test("Unicode input is preserved without shell escaping and length bounded", () => {
  const text = "Tiếng Việt 👋 ' ; $(id)";
  assert.equal(p.command({ requestId, name: "text", args: { text } }).args.text, text);
  for (const text of ["", "x".repeat(4001), "a\0b", 123])
    assert.throws(() => p.command({ requestId, name: "text", args: { text } }));
});
test("request digest binds normalized action and arguments without persisting text", () => {
  const a = p.command({ requestId, name: "text", args: { text: "one", arbitrary: true } });
  const b = p.command({ requestId, name: "text", args: { text: "two" } });
  assert.notEqual(p.digest(a), p.digest(b));
  assert.equal(p.digest(a), p.digest({ ...a, requestId: crypto.randomUUID() }));
  assert.deepEqual(Object.keys(a.args), ["text"]);
});
test("UI snapshots redact password text and description and strip unexpected properties", () => {
  const result = p.snapshot({
    snapshotId: requestId,
    elements: [
      {
        id: "e1",
        bounds: [1, 2, 30, 40],
        password: true,
        text: "secret",
        contentDescription: "secret",
        arbitrary: "private"
      }
    ]
  });
  assert.equal(result.elements[0].text, "");
  assert.equal(result.elements[0].contentDescription, "");
  assert.equal(result.elements[0].arbitrary, undefined);
  assert.throws(() => p.snapshot({ snapshotId: requestId, elements: [{ id: "e1", bounds: [0, 0, -1, 1] }] }));
});
test("frames are bounded and image metadata cannot contain executable URLs", () => {
  const data = { jpeg: "YWJj", width: 100, height: 200, screenWidth: 1000, screenHeight: 2000 };
  assert.equal(p.frame(data).jpeg, "YWJj");
  assert.throws(() => p.frame({ ...data, jpeg: "javascript:alert(1)" }));
  assert.throws(() => p.frame({ ...data, jpeg: "a".repeat(90001) }));
  assert.throws(() => p.frame({ ...data, screenWidth: Infinity }));
});

test("app diagnostics commands accept only bounded installed package identities", () => {
  for (const name of ["app_launch", "app_diagnose"]) {
    const cmd = p.command({ requestId, name, args: { packageName: "com.ismd5.notifyvn", ignored: true } });
    assert.deepEqual(cmd.args, { packageName: "com.ismd5.notifyvn" });
    for (const value of ["x", "com.app;id", "com.app --user 0", "", 15, "com." + "x".repeat(200)])
      assert.throws(() => p.command({ requestId, name, args: { packageName: value } }));
  }
  assert.throws(() => p.command({ requestId, name: "shell", args: { command: "id" } }));
});
test("app diagnostic payload strips extraneous data and bounds log size", () => {
  const safe = p.diagnostics({
    packageName: "com.ismd5.notifyvn",
    running: false,
    log: "FATAL EXCEPTION",
    secret: "ignored"
  });
  assert.deepEqual(safe, { packageName: "com.ismd5.notifyvn", running: false, log: "FATAL EXCEPTION" });
  assert.throws(() => p.diagnostics({ packageName: "com.ismd5.notifyvn", running: true, log: "x".repeat(8501) }));
  assert.throws(() => p.diagnostics({ packageName: "bad;id", running: true, log: "" }));
});

test("offline OCR command strips parameters and sanitizes text plus coordinates", () => {
  const cmd = p.command({ requestId, name: "ocr", args: { shell: "forbidden" } });
  assert.deepEqual(cmd.args, {});
  const result = p.ocr({
    text: "Xin chào Việt Nam",
    lines: [{ text: "Xin chào Việt Nam", bounds: [24, 35, 370, 90], extra: "ignored" }],
    screenWidth: 1080,
    screenHeight: 2400,
    truncated: false,
    unknown: "discard"
  });
  assert.deepEqual(result, {
    text: "Xin chào Việt Nam",
    lines: [{ text: "Xin chào Việt Nam", bounds: [24, 35, 370, 90] }],
    screenWidth: 1080,
    screenHeight: 2400,
    truncated: false
  });
  for (const item of [
    { ...result, text: "a".repeat(12001) },
    { ...result, lines: [{ text: "X", bounds: [-1, 0, 10, 10] }] },
    { ...result, lines: [{ text: "X", bounds: [10, 0, 5, 10] }] },
    { ...result, lines: [{ text: "X", bounds: [10, 0, 10000, 10] }] },
    { ...result, screenHeight: Infinity },
    { ...result, lines: [{ text: "x".repeat(501), bounds: [0, 0, 10, 10] }] }
  ])
    assert.throws(() => p.ocr(item));
});
