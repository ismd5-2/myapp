"use strict";
const vm = require("node:vm"),
  fs = require("node:fs");
const file = "admin-assets/js/layout-studio-pro.js";
const src = fs.readFileSync(file, "utf8");
if (!global.gc) throw new Error("Run node --expose-gc scripts/studio-history-benchmark.js");
function measure(label, bytes) {
  const env = { window: {}, URL, structuredClone };
  vm.runInNewContext(src, env);
  let doc = {
    homepage: { html: "<p>Việt</p>", mode: "safe", enabled: true },
    css: "x".repeat(bytes),
    navigation: [{ label: "A" }],
    pages: []
  };
  Buffer.byteLength(doc.css);
  global.gc();
  const start = process.memoryUsage().heapUsed;
  const history = env.window.LayoutStudioProfessional.createHistory(doc, { classic: label === "base" });
  const times = [];
  for (let i = 0; i < 24; i++) {
    const offset = Math.floor(((bytes - 30) * (i % 3)) / 2),
      old = doc.css;
    doc.css = old.slice(0, offset) + String.fromCharCode(65 + i) + old.slice(offset + 1);
    Buffer.byteLength(doc.css);
    const a = performance.now();
    history.record(doc);
    times.push(performance.now() - a);
  }
  global.gc();
  const delta = process.memoryUsage().heapUsed - start;
  const state = history.state();
  const changes = doc.css;
  let actions = 0;
  while (history.undo()) actions++;
  let newest, redo;
  while ((redo = history.redo())) newest = redo;
  if ((actions && newest.css !== changes) || actions !== state.undo) throw Error("round trip");
  times.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      label,
      bytes,
      median: +times[12].toFixed(3),
      p95: +times[22].toFixed(3),
      heapDelta: delta,
      undo: actions,
      tracked: state.bytes,
      checkpoints: state.checkpoints
    })
  );
}
for (const size of [1024, 1048576, 16777216]) {
  measure("base", size);
  measure("delta", size);
}
