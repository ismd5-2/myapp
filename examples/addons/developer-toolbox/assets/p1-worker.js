/* P1 conversion sandbox. Runs structured data, SQL and text diffs off the UI thread. */
"use strict";
importScripts("./p1-standards.js", "./p1-data.js", "./p1-developer.js");
self.onmessage = event => {
  const { name, text, options } = event.data || {};
  const supportedData = [
    "yaml-to-json",
    "yaml-to-toml",
    "json-to-yaml",
    "json-to-toml",
    "list-converter",
    "toml-to-json",
    "toml-to-yaml",
    "json-to-xml",
    "json-to-csv",
    "yaml-viewer"
  ];
  try {
    if (typeof text !== "string" || new TextEncoder().encode(text).length > 2097152)
      throw new Error("Input exceeds 2 MiB.");
    let result;
    if (supportedData.includes(name)) {
      result = DeveloperToolboxP1Data.convertDetailed(name, text, options || {});
    } else if (name === "sql-formatter" || name === "text-diff") {
      if (options?.other && new TextEncoder().encode(options.other).length > 2097152)
        throw new Error("Second input exceeds 2 MiB.");
      result = { text: DeveloperToolboxP1Dev.run(name, text, options || {}), warnings: [] };
    } else throw new Error("Unsupported worker operation: " + String(name));
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({ ok: false, error: String((error && error.message) || error) });
  }
};
