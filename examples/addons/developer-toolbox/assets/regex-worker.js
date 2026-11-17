"use strict";
self.onmessage = event => {
  const data = event.data || {};
  const pattern = String(data.pattern || ""),
    text = String(data.text || ""),
    replacement = String(data.replacement || "");
  let flags = String(data.flags || "");
  try {
    if (pattern.length > 4000 || text.length > 200000 || replacement.length > 10000)
      throw new Error("Regex input exceeds limits.");
    if (!/^[dgimsuvy]*$/.test(flags) || new Set(flags).size !== flags.length)
      throw new Error("Invalid/duplicate regex flags.");
    if (flags.includes("v") && flags.includes("u")) throw new Error("Flags u and v cannot be combined.");
    if (!flags.includes("g")) flags += "g";
    const regex = new RegExp(pattern, flags);
    const matches = [];
    let match,
      guard = 0;
    while ((match = regex.exec(text)) !== null) {
      if (guard++ >= 1000) throw new Error("Match limit exceeded (1000).");
      matches.push({ index: match.index, match: match[0], captures: match.slice(1), groups: match.groups || {} });
      if (match[0] === "") regex.lastIndex++;
    }
    const cases = Array.isArray(data.cases) ? data.cases : [];
    if (cases.length > 50) throw new Error("Too many test cases.");
    const testFlags = flags.replace(/[gy]/g, "");
    const testCases = cases.map(item => {
      if (typeof item.value !== "string" || item.value.length > 20000 || typeof item.expected !== "boolean")
        throw new Error("Invalid test case.");
      const matched = new RegExp(pattern, testFlags).test(item.value);
      return { value: item.value, expected: item.expected, matched, passed: matched === item.expected };
    });
    const result = {
      matches,
      count: matches.length,
      replaced: text.replace(new RegExp(pattern, flags), replacement),
      testCases,
      allCasesPassed: testCases.every(x => x.passed)
    };
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({ ok: false, error: String((error && error.message) || error) });
  }
};
