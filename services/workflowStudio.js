"use strict";
const yaml = require("yaml");
const AppError = require("./appError");
const workflowPath = /^\.github\/workflows\/[^/\\\x00-\x1f]+\.ya?ml$/;
const jobId = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const limit = 512 * 1024;
const blocks = new Set(["BLOCK_FOLDED", "BLOCK_LITERAL"]);
const scalar = node => (yaml.isScalar(node) ? node.value : null);
const values = node => (yaml.isSeq(node) ? node.items : [node]).map(scalar);
function analyze(source) {
  const issues = [],
    jobs = [],
    triggers = [],
    calls = new Set();
  const result = { issues, jobs, triggers, calls: [], fields: [] };
  if (typeof source !== "string" || Buffer.byteLength(source) > limit)
    return { ...result, issues: [{ code: "size", line: 1 }] };
  const lc = new yaml.LineCounter();
  const position = node => lc.linePos(node?.range?.[0] ?? 0);
  function issue(code, node) {
    if (issues.length < 30) issues.push({ code, line: position(node).line || 1 });
  }
  const doc = yaml.parseDocument(source, {
    lineCounter: lc,
    prettyErrors: false,
    strict: true,
    uniqueKeys: true,
    version: "1.2"
  });
  if (doc.errors.length || doc.warnings.length) {
    for (const error of [...doc.errors, ...doc.warnings].slice(0, 10))
      issue(error.code === "DUPLICATE_KEY" ? "duplicate" : "syntax", { range: error.pos });
    return result;
  }
  const root = doc.contents;
  if (!yaml.isMap(root)) {
    issue("shape", root);
    return result;
  }
  // Never expand aliases into a JS object. Inspect only direct, bounded references.
  const anchors = new Map(),
    references = new Map();
  let count = 0;
  yaml.visit(doc, {
    Node(_, node, path) {
      if (++count > 16000 || path.length > 80) throw new RangeError();
      if (node.anchor) anchors.set(node.anchor, node);
      if (yaml.isAlias(node)) {
        const target = anchors.get(node.source);
        if (!target || target.range[1] > node.range[0]) issue("alias", node);
        else references.set(node, target);
      }
    }
  });
  const resolve = node => references.get(node) || node;
  let fieldCount = 0;
  function fields(map, depth = 0) {
    if (!yaml.isMap(map)) return [];
    return map.items.flatMap(({ key, value }) => {
      if (!value?.range || typeof scalar(key) !== "string") return [];
      if (++fieldCount > 6500) throw new RangeError();
      const [start, end] = value.range;
      const nested =
        depth < 4 && key.value !== "jobs" && !value.anchor && yaml.isMap(value) ? fields(value, depth + 1) : [];
      const seq =
        depth < 3 && ["schedule"].includes(key.value) && yaml.isSeq(value)
          ? value.items.flatMap(n => fields(n, depth + 1))
          : [];
      const simple =
        yaml.isScalar(value) &&
        value.value !== null &&
        typeof value.value !== "object" &&
        !blocks.has(value.type) &&
        !value.anchor &&
        position(value).line === lc.linePos(Math.max(start, end - 1)).line;
      return [
        {
          key: key.value,
          children: [...nested, ...seq],
          start,
          end,
          line: position(key).line,
          kind: simple ? typeof value.value : "yaml",
          value: simple ? value.value : null,
          anchor: value.anchor || null,
          alias: yaml.isAlias(value) ? value.source : null
        }
      ];
    });
  }
  const area = map =>
    yaml.isMap(map) && !map.flow && !map.anchor ? { start: map.range[0], indent: position(map).col - 1 } : null;
  result.fields = fields(root);
  result.name = typeof root.get("name") === "string" ? root.get("name").slice(0, 160) : "";
  result.area = area(root);
  const on = resolve(root.get("on", true));
  const events = yaml.isMap(on) ? on.items.map(p => scalar(p.key)) : values(on);
  if (!events.length || events.some(e => typeof e !== "string" || !e)) issue("trigger", on);
  for (const event of events)
    if (typeof event === "string") {
      const options = yaml.isMap(on) ? on.get(event, true) : null;
      const branches = yaml.isMap(options)
        ? values(options.get("branches", true)).filter(v => typeof v === "string")
        : [];
      triggers.push({
        event,
        branches,
        conditional:
          yaml.isMap(options) &&
          options.items.some(p => !["branches", "inputs", "secrets", "outputs"].includes(scalar(p.key)))
      });
    }
  const list = resolve(root.get("jobs", true));
  if (!yaml.isMap(list) || !list.items.length || list.items.length > 500) {
    issue("jobs", list);
    return result;
  }
  result.jobArea = area(list);
  const edges = new Map(),
    groups = new Map();
  for (const { key, value } of list.items) {
    const id = scalar(key),
      map = resolve(value);
    if (typeof id !== "string" || !jobId.test(id) || !yaml.isMap(map)) {
      issue("job", key);
      continue;
    }
    const needs = map.get("needs", true);
    const parents = needs ? values(resolve(needs)) : [];
    if (parents.length > 500) throw new RangeError();
    if (parents.some(p => typeof p !== "string" || !jobId.test(p))) issue("dependency", needs);
    const job = {
      id,
      line: position(key).line,
      keyStart: key.range[0],
      keyEnd: key.range[1],
      end: value.range[2],
      needs: parents,
      area: map === value ? area(map) : null,
      fields: fields(map),
      steps: [],
      shared: [],
      uses: map.has("uses")
    };
    if (map !== value) job.fields = [];
    const reusable = map.get("uses");
    const local = typeof reusable === "string" && /^\.\/\.github\/workflows\/([\w.-]+\.ya?ml)$/.exec(reusable);
    if (local) calls.add(local[1]);
    job.runners = values(resolve(map.get("runs-on", true)))
      .filter(v => typeof v === "string")
      .slice(0, 12)
      .map(v => v.slice(0, 100));
    jobs.push(job);
    edges.set(id, { parents, node: needs });
    const timeout = scalar(map.get("timeout-minutes", true));
    if (
      map.has("timeout-minutes") &&
      !(Number.isSafeInteger(timeout) && timeout > 0) &&
      !(typeof timeout === "string" && ((/^\d+$/.test(timeout) && Number(timeout) > 0) || timeout.includes("${{")))
    )
      issue("timeout", map.get("timeout-minutes", true));
    const steps = resolve(map.get("steps", true));
    if (
      job.uses
        ? map.has("steps") || map.has("runs-on")
        : !map.has("runs-on") || !yaml.isSeq(steps) || !steps.items.length
    )
      issue("job", key);
    for (const prop of ["steps", "env"]) {
      const raw = map.get(prop, true),
        target = resolve(raw);
      if (!target?.anchor) continue;
      if (!groups.has(target)) groups.set(target, []);
      groups.get(target).push({ job, prop });
    }
    if (!yaml.isSeq(steps) || map !== value) continue;
    const ids = new Set();
    for (const step of steps.items) {
      const m = resolve(step);
      if (!yaml.isMap(m) || m.has("run") === m.has("uses")) {
        issue("step", step);
        continue;
      }
      const stepId = scalar(m.get("id", true));
      if (stepId && ids.has(stepId)) issue("duplicate", m);
      if (stepId) ids.add(stepId);
      const cmd = scalar(m.get("run", true));
      if (m.has("run") && (typeof cmd !== "string" || !cmd.trim()) && !yaml.isAlias(m.get("run", true)))
        issue("step", step);
      if (m.has("uses") && (!m.get("uses") || m.has("shell"))) issue("step", step);
      if (typeof cmd === "string")
        for (const match of cmd.matchAll(/(?:^|\n)\s*gh\s+workflow\s+run\s+([A-Za-z0-9_.-]+\.ya?ml)\b/g))
          calls.add(match[1]);
      const scripts = new Set();
      if (typeof cmd === "string") {
        for (const hit of cmd.matchAll(
          /(?:^|\n)\s*(?:node|bash|sh|php|python3?)\s+(?:\.\/)?((?:scripts|test)\/[\w./-]+\.(?:[cm]?js|sh|php|py))(?=\s|$)/g
        )) {
          if (!hit[1].includes("..") && hit[1].length <= 250) scripts.add(hit[1]);
          if (scripts.size === 12) break;
        }
      }
      const start = step.range[0],
        lineStart = source.lastIndexOf("\n", start - 1) + 1;
      const prefix = source.slice(lineStart, start);
      const editable = !steps.flow && step === m && !m.anchor && /^ *- +$/.test(prefix);
      job.steps.push({
        line: position(step).line,
        scripts: [...scripts],
        start: editable ? lineStart : null,
        end: step.range[2],
        fields: m === step ? fields(m) : [],
        area: editable ? area(m) : null
      });
    }
  }
  for (const [target, items] of groups)
    if (items.length > 1)
      for (const { job, prop } of items)
        job.shared.push({ prop, anchor: target.anchor, jobs: items.map(entry => entry.job.id) });
  const done = new Set(),
    visiting = new Set();
  function walk(id) {
    if (done.has(id)) return;
    const { parents, node } = edges.get(id);
    if (visiting.has(id)) {
      issue("cycle", node);
      return;
    }
    visiting.add(id);
    for (const parent of parents)
      if (!edges.has(parent)) issue("dependency", node);
      else walk(parent);
    visiting.delete(id);
    done.add(id);
  }
  for (const id of edges.keys()) walk(id);
  result.calls = [...calls];
  if (
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:gh[pousr]_[\da-zA-Z]{30,}|github_pat_[\w]{50,})\b/.test(
      source
    )
  )
    issue("secret", root);
  return result;
}
function inspect(source) {
  try {
    return analyze(source);
  } catch {
    return { issues: [{ code: "complex", line: 1 }], jobs: [], triggers: [], fields: [], calls: [] };
  }
}
function validate(files) {
  for (const file of files) {
    if (!workflowPath.test(file.path) || file.base64 === null) continue;
    const model = inspect(Buffer.from(file.base64, "base64").toString("utf8"));
    const problem = model.issues[0];
    if (problem) throw new AppError(400, "workflow_studio.invalid", { path: file.path, line: problem.line });
  }
}
module.exports = { inspect, validate, workflowPath, limit };
