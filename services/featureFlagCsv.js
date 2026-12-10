"use strict";

const AppError = require("./appError");
const headers = ["key", "name", "description", "enabled", "rollout"];

function parseRows(source, maxBytes, maxRows) {
  if (typeof source !== "string" || Buffer.byteLength(source) > maxBytes) throw new AppError(413, "errors.validation");
  const csv = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows = [];
  let values = [],
    field = "",
    quoting = false,
    quoted = false,
    line = 1,
    row = 1;
  function pushRow() {
    values.push(field);
    if (values.length > 1 || field !== "" || quoted) rows.push({ row, values });
    values = [];
    field = "";
    quoted = false;
    row = line + 1;
    if (rows.length > maxRows + 1) throw new AppError(413, "errors.validation");
  }
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoting) {
      if (ch === '"' && csv[i + 1] === '"') {
        field += ch;
        i++;
      } else if (ch === '"') {
        quoting = false;
        quoted = true;
      } else field += ch;
    } else if (ch === ",") {
      values.push(field);
      field = "";
      quoted = false;
    } else if (ch === "\n") pushRow();
    else if (ch === '"' && !field && !quoted) quoting = true;
    else if (ch === '"' || quoted) return { rows: [], errors: [{ row, error: "csv_syntax" }] };
    else field += ch;
    if (ch === "\n") line++;
  }
  if (quoting) return { rows: [], errors: [{ row, error: "csv_syntax" }] };
  pushRow();
  return { rows, errors: [] };
}

function parse(source, maxBytes, maxRows) {
  const parsed = parseRows(source, maxBytes, maxRows);
  if (parsed.errors.length) return parsed;
  const { rows } = parsed;
  const header = rows.shift();
  if (header?.values.length !== headers.length || !headers.every((value, i) => value === header.values[i].trim()))
    return { rows: [], errors: [{ row: header?.row ?? 1, error: "csv_header" }] };
  if (!rows.length) return { rows: [], errors: [{ row: header.row + 1, error: "invalid" }] };
  const errors = [];
  const valid = [];
  for (const item of rows) {
    const [key, name, description, enabled, rollout] = item.values;
    const state = enabled?.trim().toLowerCase();
    if (
      item.values.length !== headers.length ||
      !["true", "false"].includes(state) ||
      !/^\d{1,3}(?:\.\d+)?$/.test(rollout.trim())
    ) {
      errors.push({ row: item.row, error: "invalid" });
      continue;
    }
    valid.push({
      row: item.row,
      value: { key, name, description, enabled: state === "true", rollout: Number(rollout), roles: [], users: [] }
    });
  }
  return { rows: valid, errors };
}

module.exports = { parse, parseRows };
