"use strict";
const crypto = require("node:crypto");
const fingerprint = text => crypto.createHash("sha256").update(text).digest("base64url");
function applyEntry(row, entry, actor, at) {
  const { key, base: before, value, code, custom, source } = entry;
  const suggestion = row.suggestions?.[key];
  const machine = !!entry.suggestion && entry.suggestion === value;
  let target, field;
  if (custom) {
    target = row.customMessages ||= {};
    field = key;
  } else {
    target = row.messages ||= {};
    const parts = key.split(".");
    field = parts.pop();
    for (const part of parts) target = target[part] ||= {};
  }
  if (value) target[field] = value;
  else delete target[field];
  if (row.suggestions) delete row.suggestions[key];
  if (!value) (row.inherit ||= {})[key] = true;
  else if (row.inherit) delete row.inherit[key];
  const origins = (row.origins ||= {});
  if (!value) delete origins[key];
  else
    origins[key] = {
      type: machine ? "machine" : "manual",
      sourceHash: fingerprint(code === "vi" && !custom ? value : source)
    };
  if (value && code !== "vi" && !custom && !entry.automatic) {
    const memory = (row.memory ||= {});
    const hash = fingerprint(source);
    memory[hash] = value;
  }
  return {
    key,
    before,
    after: entry.next,
    actor,
    at,
    origin: origins[key]?.type || "base",
    reviewed: !entry.automatic && !!suggestion
  };
}

function record(row, history) {
  if (!history.length) return;
  row.history = [...history, ...(row.history || [])].slice(0, 250);
  row.translation = { ...row.translation, revision: (row.translation?.revision || 0) + 1 };
}
module.exports = { applyEntry, record, fingerprint };
