(function (global) {
  "use strict";
  const own = (v, k) => Object.prototype.hasOwnProperty.call(v, k);
  const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
  function parse(text) {
    if (typeof text !== "string" || text.length > 10485760) throw new Error("Input too large (10 MiB limit)");
    return JSON.parse(text);
  }
  function minify(text) {
    return JSON.stringify(parse(text));
  }
  function pointer(base, key) {
    return base + "/" + String(key).replace(/~/g, "~0").replace(/\//g, "~1");
  }
  function diff(left, right) {
    let visited = 0;
    const changes = [],
      patch = [];
    function add(op, path, oldValue, newValue) {
      if (changes.length >= 3000) throw new Error("Diff result exceeds 3000 changes.");
      changes.push({ op, path, before: oldValue, after: newValue });
      const step = { op, path };
      if (op !== "remove") step.value = newValue;
      patch.push(step);
    }
    function walk(a, b, path, depth) {
      if (++visited > 100000 || depth > 150) throw new Error("JSON too complex to diff.");
      if (Object.is(a, b)) return;
      if (Array.isArray(a) && Array.isArray(b)) {
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i++) walk(a[i], b[i], pointer(path, i), depth + 1);
        for (let i = a.length - 1; i >= b.length; i--) add("remove", pointer(path, i), a[i], undefined);
        for (let i = a.length; i < b.length; i++) add("add", pointer(path, i), undefined, b[i]);
        return;
      }
      if (object(a) && object(b)) {
        for (const k of Object.keys(a).sort()) if (!own(b, k)) add("remove", pointer(path, k), a[k], undefined);
        for (const k of Object.keys(b).sort()) {
          if (!own(a, k)) add("add", pointer(path, k), undefined, b[k]);
          else walk(a[k], b[k], pointer(path, k), depth + 1);
        }
        return;
      }
      add("replace", path, a, b);
    }
    walk(left, right, "", 0);
    return { count: changes.length, changes, patch, visited };
  }
  function diffJson(a, b) {
    return diff(parse(a), parse(b));
  }
  const api = { parse, minify, diff, diffJson, pointer };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxJsonDiff = api;
})(typeof globalThis === "object" ? globalThis : self);
