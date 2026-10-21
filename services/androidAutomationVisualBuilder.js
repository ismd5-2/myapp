"use strict";

// S4 visual-builder document adapter. Never executes script content.
// The backend S2 validator is the sole authority for budgets, scopes and commands.
const { validateWorkflow } = require("./androidAutomationWorkflow");
const MAX_NODES = 60;
const TYPES = new Set(["sleep", "command", "tapElement", "readText", "ifText", "repeat"]);
function invalid() {
  const error = new Error("ANDROID_VISUAL_BUILDER_INVALID");
  error.code = "ANDROID_VISUAL_BUILDER_INVALID";
  throw error;
}
function plain(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function toVisual(raw) {
  const workflow = validateWorkflow(raw);
  if (workflow.javascript !== undefined) invalid(); // Never silently convert executable JS to visual nodes.
  let count = 0;
  function nodes(steps, path) {
    return steps.map((step, index) => {
      if ((++count > MAX_NODES && workflow.executionMode !== "continuous") || !TYPES.has(step.type)) invalid();
      const id = path ? path + "." + index : String(index);
      const { then: yes, else: no, steps: nested, ...props } = step;
      const node = { id, type: step.type, props: clone(props) };
      if (step.type === "ifText") {
        node.then = nodes(yes, id + ".then");
        node.else = nodes(no || [], id + ".else");
      } else if (step.type === "repeat") {
        node.children = nodes(nested, id + ".repeat");
      }
      return node;
    });
  }
  return {
    formatVersion: 1,
    id: workflow.id,
    title: workflow.title,
    scopes: clone(workflow.scopes),
    ...(workflow.executionMode === "continuous" ? { executionMode: "continuous" } : {}),
    nodes: nodes(workflow.steps, "")
  };
}
function toWorkflow(visual) {
  if (
    !plain(visual) ||
    Object.keys(visual).some(
      key => !["formatVersion", "id", "title", "scopes", "nodes", "executionMode"].includes(key)
    ) ||
    (visual.executionMode !== undefined && !["once", "continuous"].includes(visual.executionMode)) ||
    visual.formatVersion !== 1 ||
    !Array.isArray(visual.nodes)
  )
    invalid();
  let count = 0;
  function steps(nodes, depth = 0) {
    if (depth > 4 || !Array.isArray(nodes) || (nodes.length > MAX_NODES && visual.executionMode !== "continuous"))
      invalid();
    return nodes.map(node => {
      if (
        !plain(node) ||
        !TYPES.has(node.type) ||
        !plain(node.props) ||
        (++count > MAX_NODES && visual.executionMode !== "continuous")
      )
        invalid();
      const keys =
        node.type === "ifText"
          ? ["id", "type", "props", "then", "else"]
          : node.type === "repeat"
            ? ["id", "type", "props", "children"]
            : ["id", "type", "props"];
      if (Object.keys(node).some(key => !keys.includes(key)) || node.props.type !== node.type) invalid();
      if (["then", "else", "steps"].some(key => Object.hasOwn(node.props, key))) invalid();
      const step = clone(node.props);
      if (node.type === "ifText") {
        step.then = steps(node.then, depth + 1);
        step.else = steps(node.else, depth + 1);
      } else if (node.type === "repeat") step.steps = steps(node.children, depth + 1);
      return step;
    });
  }
  return validateWorkflow({
    formatVersion: 1,
    id: visual.id,
    title: visual.title,
    scopes: visual.scopes,
    ...(visual.executionMode === "continuous" ? { executionMode: "continuous" } : {}),
    steps: steps(visual.nodes)
  });
}
module.exports = { toVisual, toWorkflow };
