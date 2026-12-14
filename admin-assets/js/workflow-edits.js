"use strict";
// Edits are offsets into the exact inspected text, not a serialization of the parsed workflow.
(() => {
  const eol = text => (text.includes("\r\n") ? "\r\n" : "\n");
  const replace = (text, start, end, value) => text.slice(0, start) + value + text.slice(end);
  const name = /^[A-Za-z_][A-Za-z0-9_-]*$/;
  const align = (text, value) => value.replace(/\r?\n/g, eol(text));
  const row = (text, i) => text.lastIndexOf("\n", i - 1) + 1;
  function field(text, item, key, value) {
    const f = item.fields.find(entry => entry.key === key);
    if (f?.alias || f?.anchor) throw Error("shared");
    const nl = eol(text);
    const raw = key === "needs" || key === "timeout-minutes" || f?.kind === "yaml" || f?.kind === "boolean";
    let body = raw ? align(text, value) : JSON.stringify(value);
    if (f) {
      if (raw ? align(text, value) === text.slice(f.start, f.end) : value === f.value) return text;
      if (raw && text[f.end - 1] === "\n" && !body.endsWith("\n")) body += nl;
      return replace(text, f.start, f.end, body);
    }
    if (!item.area || !value.trim()) throw Error("complex");
    const at = item.area.start;
    return replace(text, at, at, key + ": " + body + nl + " ".repeat(item.area.indent));
  }
  function reorder(text, steps, from, to) {
    if (!steps[from] || !steps[to] || steps.some(s => s.start === null)) throw Error("complex");
    if (from === to) return text;
    const parts = steps.map(s => text.slice(s.start, s.end));
    parts.splice(to, 0, ...parts.splice(from, 1));
    // Gaps and comments between list items stay at their original positions.
    for (let i = steps.length - 1; i >= 0; i--) {
      let part = parts[i];
      if (!part.endsWith("\n") && i < steps.length - 1) part += eol(text);
      text = replace(text, steps[i].start, steps[i].end, part);
    }
    return text;
  }
  function step(text, job, index, action) {
    const s = job.steps[index];
    if (!s || s.start === null) throw Error("complex");
    if (action === "delete") {
      if (job.steps.length < 2) throw Error("step");
      return replace(text, s.start, s.end, "");
    }
    const chunk = text.slice(s.start, s.end);
    const nl = eol(text);
    const pad = chunk.match(/^ */)[0];
    const add = action === "copy" ? chunk : pad + '- name: "New step"' + nl + pad + '  run: echo "OK"' + nl;
    return replace(text, s.end, s.end, (chunk.endsWith("\n") ? "" : nl) + add + (add.endsWith("\n") ? "" : nl));
  }
  function job(text, model, current, action, id) {
    if (!model.jobArea || (current && !current.area)) throw Error("complex");
    if (action !== "delete" && (!name.test(id) || model.jobs.some(j => j.id === id))) throw Error("job");
    const nl = eol(text),
      pad = " ".repeat(model.jobArea.indent);
    if (action === "delete" || action === "rename") {
      if (
        model.jobs.some(j => j.needs.includes(current.id)) ||
        text.includes("needs." + current.id) ||
        text.includes("jobs." + current.id)
      )
        throw Error("dependency");
      if (action === "rename") return replace(text, current.keyStart, current.keyEnd, id);
      if (model.jobs.length < 2) throw Error("jobs");
      return replace(text, row(text, current.keyStart), current.end, "");
    }
    const at = model.jobs.at(-1).end;
    let content =
      pad +
      id +
      ":" +
      nl +
      pad +
      "  runs-on: ubuntu-24.04" +
      nl +
      pad +
      "  steps:" +
      nl +
      pad +
      "    - run: echo OK" +
      nl;
    if (action === "copy") {
      if (current.shared.length) throw Error("shared");
      content = pad + id + text.slice(current.keyEnd, current.end);
    }
    return replace(text, at, at, (text[at - 1] === "\n" ? "" : nl) + content + (content.endsWith("\n") ? "" : nl));
  }
  function simulate(model, event, branch) {
    const rule = model.triggers.find(t => t.event === event);
    const match = !rule
      ? "skip"
      : rule.conditional || rule.branches.some(b => !/^[\w./-]+$/.test(b))
        ? "unknown"
        : rule.branches.length && !rule.branches.includes(branch)
          ? "skip"
          : "expected";
    return model.jobs.map(j => {
      const condition = j.fields.find(f => f.key === "if");
      const status =
        match === "skip" || condition?.value === false
          ? "skip"
          : condition || j.needs.length || j.fields.some(f => f.key === "strategy")
            ? "unknown"
            : match;
      return {
        id: j.id,
        status,
        reason:
          match === "skip"
            ? "trigger"
            : condition
              ? "if"
              : j.needs.length
                ? "needs"
                : j.fields.some(f => f.key === "strategy")
                  ? "strategy"
                  : "trigger"
      };
    });
  }
  function diff(a, b) {
    const before = a.split(/\r?\n/),
      after = b.split(/\r?\n/);
    let start = 0,
      l = before.length,
      r = after.length;
    while (start < l && start < r && before[start] === after[start]) start++;
    while (l > start && r > start && before[l - 1] === after[r - 1]) {
      l--;
      r--;
    }
    return { line: start + 1, removed: before.slice(start, l), added: after.slice(start, r) };
  }
  function impact(before, oldModel, after, model) {
    const jobs = new Set(),
      shared = new Set(),
      risks = new Set();
    const get = (text, f) => (f ? text.slice(f.start, f.end) : null);
    const compare = (a, b) => {
      const left = new Map(a.map(f => [f.key, f])),
        right = new Map(b.map(f => [f.key, f]));
      return [...new Set([...left.keys(), ...right.keys()])].filter(
        key => get(before, left.get(key)) !== get(after, right.get(key))
      );
    };
    const global = compare(oldModel.fields, model.fields).filter(k => k !== "jobs");
    for (const key of global) risks.add(key);
    const oldJobs = new Map(oldModel.jobs.map(j => [j.id, j])),
      newJobs = new Map(model.jobs.map(j => [j.id, j]));
    for (const id of new Set([...oldJobs.keys(), ...newJobs.keys()])) {
      const a = oldJobs.get(id),
        b = newJobs.get(id);
      if (a && b && before.slice(a.keyStart, a.end) === after.slice(b.keyStart, b.end)) continue;
      jobs.add(id);
      const keys = compare(a?.fields || [], b?.fields || []);
      if (!a || !b) risks.add("jobs");
      for (const key of keys) risks.add(key);
      for (const j of [a, b])
        for (const group of j?.shared || []) {
          if (!keys.includes(group.prop)) continue;
          shared.add(group.jobs.join(", "));
          for (const linked of group.jobs) jobs.add(linked);
        }
    }
    const delta = diff(before, after);
    const lines = [...delta.removed, ...delta.added].join("\n");
    for (const pattern of [
      "permissions",
      "self-hosted",
      "secrets",
      "environment",
      "release-gate",
      "main",
      "production"
    ])
      if (new RegExp("\\b" + pattern + "\\b", "i").test(lines)) risks.add(pattern);
    return { jobs: [...jobs], shared: [...shared], fields: [...risks], global, delta };
  }
  // Numeric five-field schedules only. Leave cron extensions and DST ambiguity to the provider.
  function schedule(cron, zone = "UTC", now = Date.now()) {
    if (typeof cron !== "string" || cron.length > 120) return [];
    const parts = cron.trim().split(/\s+/);
    if (parts.length !== 5) return [];
    const ranges = [
      [0, 59],
      [0, 23],
      [1, 31],
      [1, 12],
      [0, 6]
    ];
    const sets = parts.map((part, i) => {
      const set = new Set(),
        [min, max] = ranges[i];
      for (const span of part.split(",")) {
        const m = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(span);
        if (!m || (m[1] === "*" && m[2])) return null;
        const from = m[1] === "*" ? min : Number(m[1]);
        const to = m[2] ? Number(m[2]) : m[1] === "*" || m[3] ? max : from;
        const step = Number(m[3] || 1);
        if (!step || from < min || to > max || from > to) return null;
        for (let n = from; n <= to; n += step) set.add(n);
      }
      return set;
    });
    if (sets.includes(null)) return [];
    let fmt;
    try {
      fmt = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        hourCycle: "h23",
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
      });
    } catch {
      return [];
    }
    const results = [];
    // Check once per hour for the offset, then only candidate minutes in that hour.
    let start = Math.floor(now / 3600000) * 3600000;
    for (let i = 0; i < 24 * 370 && results.length < 3; i++, start += 3600000) {
      const local = Object.fromEntries(fmt.formatToParts(start).map(p => [p.type, Number(p.value)]));
      if (local.minute !== 0) return [];
      if (!sets[1].has(local.hour) || !sets[3].has(local.month)) continue;
      const dow = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
      const domOk = sets[2].has(local.day),
        dowOk = sets[4].has(dow);
      if (parts[2] === "*" || parts[4] === "*" ? !(domOk && dowOk) : !(domOk || dowOk)) continue;
      for (const minute of [...sets[0]].sort((a, b) => a - b)) {
        const at = start + minute * 60000;
        if (at > now) results.push(at);
        if (results.length === 3) break;
      }
    }
    return results;
  }
  const edits = { field, reorder, job, step, simulate, diff, impact, schedule };
  if (typeof window !== "undefined") window.WorkflowEdits = edits;
  else module.exports = edits;
})();
