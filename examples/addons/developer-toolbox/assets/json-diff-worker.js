"use strict";
importScripts("/api/addons/developer-toolbox/assets/assets/json-diff.js");
self.onmessage = event => {
  const task = event.data || {};
  try {
    if (task.action === "minify") {
      self.postMessage({ ok: true, result: DeveloperToolboxJsonDiff.minify(task.left) });
    } else if (task.action === "diff") {
      self.postMessage({ ok: true, result: DeveloperToolboxJsonDiff.diffJson(task.left, task.right) });
    } else throw new Error("Unknown JSON worker operation.");
  } catch (error) {
    self.postMessage({ ok: false, error: String((error && error.message) || error) });
  }
};
