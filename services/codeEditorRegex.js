"use strict";
// RE2 uses code-point offsets. Monaco, Node and browser substring use UTF-16.
// Keep the WASM matcher off the HTTP thread and never trust client-supplied ranges.
const { parentPort, workerData } = require("node:worker_threads");
const { RE2 } = require("re2-wasm");
function wordBefore(text, index) {
  const low = text.charCodeAt(index - 1);
  const offset = low >= 0xdc00 && low <= 0xdfff ? 2 : 1;
  return /[\p{L}\p{N}\p{M}_$]/u.test(text.slice(Math.max(0, index - offset), index));
}
function wordAfter(text, index) {
  return /^[\p{L}\p{N}\p{M}_$]/u.test(text.slice(index, index + 2));
}
function ranges(re, { text, from, limit, word }) {
  const matches = [];
  let offset = from,
    point = 0;
  for (let i = 0; i < from; point++) i += text.codePointAt(i) > 0xffff ? 2 : 1;
  re.lastIndex = point;
  let m;
  while ((m = re.exec(text))) {
    if (!m[0].length) return { error: "regex_empty" };
    if (m.index < point) return { error: "regex_invalid" };
    while (point < m.index && offset < text.length) {
      offset += text.codePointAt(offset) > 0xffff ? 2 : 1;
      point++;
    }
    const start = offset;
    const end = start + m[0].length;
    if (text.slice(start, end) !== m[0]) return { error: "regex_invalid" };
    while (offset < end) {
      offset += text.codePointAt(offset) > 0xffff ? 2 : 1;
      point++;
    }
    re.lastIndex = point;
    if (word && (wordBefore(text, start) || wordAfter(text, end))) continue;
    matches.push([start, end]);
    if (matches.length >= limit) break;
  }
  return { matches };
}
function start() {
  const pattern = new RE2(workerData.query, workerData.matchCase ? "gu" : "giu");
  for (const probe of ["", "a! 1_", " \nword\n", "ệ"]) {
    pattern.lastIndex = 0;
    if (pattern.exec(probe)?.[0] === "") return parentPort.postMessage({ error: "regex_empty" });
  }
  parentPort.on("message", input => {
    try {
      parentPort.postMessage(ranges(pattern, input));
    } catch {
      parentPort.postMessage({ error: "regex_invalid" });
    }
  });
  parentPort.postMessage({ ready: true });
}
if (parentPort && workerData?.codeEditorRegex) {
  try {
    start();
  } catch {
    parentPort.postMessage({ error: "regex_invalid" });
  }
}
module.exports = { wordBefore, wordAfter };
