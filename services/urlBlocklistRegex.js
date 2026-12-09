const { WrappedRE2 } = require("re2-wasm/build/wasm/re2.js");

const perHost = 16;
const perSnapshot = 128;
// The pinned WASM binding predates FinalizationRegistry. Own its handles explicitly.
const dispose = new FinalizationRegistry(handle => handle.delete());

function compile(path, caseSensitive = true) {
  if (typeof path !== "string" || path.length > 160 || /[^\x21-\x7e]|#/.test(path)) return null;
  // A literal first segment fixes the route scope and bounds hot-path evaluations.
  const prefix = /^\/([A-Za-z0-9_-]{1,64})\//.exec(path)?.[1];
  if (!prefix) return null;
  const tail = path.slice(prefix.length + 2);
  if (!tail || /\\[1-9]|\(\?[imsU-]|\{\d*,?\d{3,}\}/.test(tail)) return null;
  // Check group balance independently before inserting the anchors.
  const candidate = new WrappedRE2(tail, caseSensitive === false, false, false);
  const valid = candidate.ok();
  candidate.delete();
  if (!valid) return null;
  const handle = new WrappedRE2(`^/${prefix}/(?:${tail})$`, caseSensitive === false, false, false);
  if (!handle.ok()) {
    handle.delete();
    return null;
  }
  const pattern = {
    prefix: prefix.toLowerCase(),
    test: path => handle.match(path, 0, false).index === 0,
    close() {
      if (dispose.unregister(pattern)) handle.delete();
    }
  };
  dispose.register(pattern, handle, pattern);
  return pattern;
}

function valid(path) {
  const pattern = compile(path);
  pattern?.close();
  return Boolean(pattern);
}

function withinLimits(rules) {
  const hosts = new Map();
  let total = 0;
  for (const rule of rules) {
    if (rule.matchType !== "regex") continue;
    const count = (hosts.get(rule.host) || 0) + 1;
    if (++total > perSnapshot || count > perHost) return false;
    hosts.set(rule.host, count);
  }
  return true;
}

module.exports = { compile, valid, withinLimits };
