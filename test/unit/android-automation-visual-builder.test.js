"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { toVisual, toWorkflow } = require("../../services/androidAutomationVisualBuilder");
const { validateWorkflow } = require("../../services/androidAutomationWorkflow");

const base = {
  formatVersion: 1,
  id: "visual_demo",
  title: "Visual demo",
  scopes: ["ui.read", "ui.control"],
  steps: [
    { type: "readText", selector: { resourceId: "example:id/title" }, output: "title" },
    {
      type: "ifText",
      selector: { text: "Ready" },
      operator: "contains",
      value: "Ready",
      then: [{ type: "tapElement", selector: { text: "Continue" } }],
      else: [{ type: "sleep", ms: 100 }]
    },
    { type: "repeat", times: 2, steps: [{ type: "sleep", ms: 50 }] }
  ]
};
test("S4 visual adapter round-trips nested workflow without changing executable semantics", () => {
  const normalized = validateWorkflow(base);
  const visual = toVisual(base);
  assert.equal(visual.nodes[1].then[0].type, "tapElement");
  assert.equal(visual.nodes[2].children[0].type, "sleep");
  assert.deepEqual(toWorkflow(visual), normalized);
});
test("S4 refuses executable JavaScript visual conversion", () => {
  assert.throws(
    () =>
      toVisual({
        formatVersion: 1,
        id: "script_js",
        title: "Script",
        scopes: ["ui.read"],
        javascript: 'api.command("ui.inspect");'
      }),
    /ANDROID_VISUAL_BUILDER_INVALID/
  );
});
test("S4 rejects visual nodes with unknown or injected properties", () => {
  const visual = toVisual(base);
  visual.nodes[0].props.untrusted = true;
  assert.throws(() => toWorkflow(visual), /ANDROID_WORKFLOW_INVALID_SCHEMA/);
});
test("S4 rejects visual workflow exceeding S2 sleep budget", () => {
  const visual = toVisual(base);
  visual.nodes = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    type: "sleep",
    props: { type: "sleep", ms: 10000 }
  }));
  assert.throws(() => toWorkflow(visual), /ANDROID_WORKFLOW_SLEEP_BUDGET/);
});
