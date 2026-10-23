"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { runWorkflow, validateWorkflow } = require("../../services/androidAutomationWorkflow");

const program = javascript => ({
  formatVersion: 1,
  id: "js_demo",
  title: "JS demo",
  scopes: ["ui.read", "ui.control"],
  javascript
});
function host(extra = {}) {
  const calls = [],
    events = [];
  return {
    calls,
    events,
    runId: crypto.randomUUID(),
    authorize: async () => true,
    dispatch: async command => {
      calls.push(command);
      return command.name === "inspect"
        ? {
            snapshot: {
              snapshotId: crypto.randomUUID(),
              elements: [{ id: "e1", text: "Ready", bounds: [0, 0, 10, 10], enabled: true, clickable: true }]
            }
          }
        : { ok: true };
    },
    onEvent: event => events.push(event),
    ...extra
  };
}
test("QuickJS executes live read/branch/click and finite JavaScript loops", async () => {
  const h = host();
  const result = await runWorkflow(
    program(
      'if(api.readText({text:"Ready"}) === "Ready") api.click({text:"Ready"}); for(let i=0;i<3;i++) api.sleep(0);'
    ),
    h
  );
  assert.equal(result.stepCount, 5);
  assert.deepEqual(
    h.calls.map(x => x.name),
    ["inspect", "inspect", "tap_element"]
  );
  assert.deepEqual(result.outputs, { value: "Ready" });
  assert(h.events.every(x => !JSON.stringify(x).includes("Ready")));
});
test("QuickJS has no Node, host process, filesystem, network, module loader or credentials", async () => {
  await runWorkflow(
    program(`
    for(const name of ["process","require","fetch","Buffer","WebSocket","Worker","Deno"])
      if(typeof globalThis[name] !== "undefined") throw new Error(name);
    if(typeof ({}).constructor.constructor("return typeof process")() !== "string") throw new Error("escape");
    if(({}).constructor.constructor("return typeof process")() !== "undefined") throw new Error("escape");
    api.sleep(0);
  `),
    host()
  );
  await assert.rejects(() => runWorkflow(program('import("node:fs")'), host()), /JS_RUNTIME_FAILED/);
});
test("QuickJS stops endless computation while leaving the host event loop responsive", async () => {
  let timerFired = false;
  const timer = setTimeout(() => {
    timerFired = true;
  }, 20);
  try {
    await assert.rejects(() => runWorkflow(program("while(true){}"), host({ timeoutMs: 5000 })), /JS_RUNTIME_FAILED/);
  } finally {
    clearTimeout(timer);
  }
  assert.equal(timerFired, true);
});
test("QuickJS memory exhaustion is contained and a subsequent run works", async () => {
  await assert.rejects(
    () => runWorkflow(program('const a=[]; while(true) a.push(new Array(100000).fill("x"));'), host()),
    /JS_RUNTIME_FAILED/
  );
  await runWorkflow(program("api.sleep(0);"), host());
});
test("JavaScript steps cannot bypass declared scope or protocol validation", async () => {
  const h = host();
  await assert.rejects(
    () => runWorkflow({ ...program('api.click({text:"Ready"});'), scopes: ["ui.read"] }, h),
    /MISSING_SCOPE/
  );
  assert.equal(h.calls.length, 0);
  await assert.rejects(() => runWorkflow(program('api.command("shell",{command:"id"});'), host()), /INVALID_STEP/);
});
test("JavaScript uses the same cumulative 60-step budget across bridge calls", async () => {
  const h = host();
  await assert.rejects(() => runWorkflow(program("for(let i=0;i<61;i++) api.sleep(0);"), h), /WORKFLOW_BUDGET/);
  assert.equal(h.events.filter(x => x.status === "completed").length, 60);
});
test("A JavaScript catch cannot continue after an uncertain device outcome", async () => {
  const h = host({
    dispatch: async () => {
      const e = new Error("unknown");
      e.code = "ANDROID_AUTOMATION_OUTCOME_UNKNOWN";
      throw e;
    }
  });
  let attempts = 0;
  h.authorize = async () => {
    attempts++;
    return true;
  };
  await assert.rejects(
    () => runWorkflow(program('try {api.click({text:"Ready"});} catch(e) {} api.click({text:"Ready"});'), h),
    /unknown/
  );
  assert.equal(attempts, 1);
});
test("JavaScript cancellation and revoked permission stop subsequent commands", async () => {
  const c = new AbortController(),
    h = host({ signal: c.signal });
  const running = runWorkflow(program("api.sleep(10000); api.click({text:'Ready'});"), h);
  setTimeout(() => c.abort(), 100);
  await assert.rejects(() => running, /CANCELLED/);
  assert.equal(h.calls.length, 0);
  const denied = host({ authorize: async () => false });
  await assert.rejects(() => runWorkflow(program('api.readText({text:"Ready"});'), denied), /NOT_AUTHORIZED/);
  assert.equal(denied.calls.length, 0);
});
test("JavaScript and declarative steps cannot be mixed and async jobs are unsupported", async () => {
  assert.throws(
    () => validateWorkflow({ ...program("api.sleep(0)"), steps: [{ type: "sleep", ms: 0 }] }),
    /INVALID_SCHEMA/
  );
  await assert.rejects(() => runWorkflow(program("return Promise.resolve(1);"), host()), /JS_RUNTIME_FAILED/);
});

test("Malformed JavaScript bridge data cannot put guest/UI text into server errors", async () => {
  const marker = "private-ui-text-that-must-not-be-logged";
  await assert.rejects(
    () => runWorkflow(program("__step(" + JSON.stringify(marker) + ");"), host()),
    error => error.code === "ANDROID_WORKFLOW_JS_PROTOCOL" && !String(error).includes(marker)
  );
});

test("QuickJS can read offline OCR text only with screen.read scope", async () => {
  const workflow = {
    formatVersion: 1,
    id: "ocr_script",
    title: "QuickJS OCR",
    scopes: ["screen.read"],
    javascript: 'if(api.readOcr() !== "Xin chào") throw Error("wrong OCR");'
  };
  const sent = [];
  const h = host({
    authorize: async ({ scope }) => scope === "screen.read",
    dispatch: async cmd => {
      sent.push(cmd.name);
      return {
        ok: true,
        ocr: { text: "Xin chào", lines: [], screenWidth: 1080, screenHeight: 2400, truncated: false }
      };
    }
  });
  const result = await runWorkflow(workflow, h);
  assert.equal(result.status, "completed");
  assert.deepEqual(sent, ["ocr"]);
  assert.deepEqual(result.outputs, { value: "Xin chào" });
  await assert.rejects(runWorkflow({ ...workflow, scopes: ["ui.read"] }, h), /INVALID_STEP/);
});
