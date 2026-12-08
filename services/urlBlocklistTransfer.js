const AppError = require("./appError");
const { parseRows } = require("./featureFlagCsv");
const LIMIT = 256 * 1024;
const ROWS = 250;
const columns = ["host", "path", "method", "layers", "enabled", "note", "matchType", "caseSensitive", "expiresAt"];
const spreadsheetFormula = /^[\p{White_Space}\uFEFF]*[=+@-]|^[\t\r\n]/u;

function csvText(value) {
  const text = String(value ?? "");
  return '"' + (/^'/.test(text) || spreadsheetFormula.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
}

function encode(format, rules) {
  if (!["json", "csv", "txt"].includes(format)) throw new AppError(400, "errors.validation");
  const items = rules.map(rule =>
    Object.fromEntries(columns.filter(key => rule[key] !== undefined).map(key => [key, rule[key]]))
  );
  const data =
    format === "json"
      ? JSON.stringify({ rules: items }, null, 2)
      : format === "txt"
        ? items.map(rule => "https://" + rule.host + rule.path).join("\n")
        : [
            columns.join(","),
            ...items.map(rule =>
              columns
                .map(key => {
                  const value = rule[key];
                  if (Array.isArray(value)) return csvText(value.join("|"));
                  if (value instanceof Date) return csvText(value.toISOString());
                  return csvText(value);
                })
                .join(",")
            )
          ].join("\r\n");
  if (Buffer.byteLength(data) > LIMIT) throw new AppError(413, "errors.validation");
  return { format, data, count: items.length };
}

function decode({ format, content, host }) {
  if (typeof content !== "string" || content.includes("\uFFFD")) throw new AppError(400, "errors.validation");
  if (Buffer.byteLength(content) > LIMIT) throw new AppError(413, "errors.validation");
  const text = content.replace(/^\uFEFF/, "");
  let rows;
  if (format === "json") {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { rows: [], errors: [{ row: 1, error: "errors.validation" }] };
    }
    const values = Array.isArray(parsed) ? parsed : parsed?.rules;
    if (!Array.isArray(values)) throw new AppError(400, "errors.validation");
    rows = values.map((value, index) => ({ row: index + 1, value }));
  } else if (format === "txt") {
    rows = text
      .split(/\r?\n/)
      .map((path, index) => ({ row: index + 1, value: { path: path.trim(), host } }))
      .filter(item => item.value.path);
  } else if (format === "csv") {
    const parsed = parseRows(text, LIMIT, ROWS);
    const header = parsed.rows.shift();
    if (parsed.errors.length || !header || header.values.join(",") !== columns.join(","))
      return { rows: [], errors: [{ row: parsed.errors[0]?.row || 1, error: "errors.validation" }] };
    rows = parsed.rows.map(({ row, values }) => {
      if (values.length !== columns.length) return { row, value: null };
      const [host, path, method, layers, enabled, rawNote, matchType, caseSensitive, expiresAt] = values;
      const note =
        rawNote.startsWith("'") && (rawNote[1] === "'" || spreadsheetFormula.test(rawNote.slice(1)))
          ? rawNote.slice(1)
          : rawNote;
      return {
        row,
        value: {
          host,
          path,
          method,
          layers: layers.split("|"),
          note,
          enabled: enabled === "true" ? true : enabled === "false" ? false : enabled,
          ...(matchType ? { matchType } : {}),
          ...(caseSensitive
            ? { caseSensitive: caseSensitive === "true" ? true : caseSensitive === "false" ? false : caseSensitive }
            : {}),
          ...(expiresAt ? { expiresAt } : {})
        }
      };
    });
  } else throw new AppError(400, "errors.validation");
  if (rows.length > ROWS) throw new AppError(413, "errors.validation");
  if (!rows.length) return { rows: [], errors: [{ row: 1, error: "errors.validation" }] };
  const errors = rows
    .filter(
      ({ value }) => !value || typeof value !== "object" || Object.keys(value).some(key => !columns.includes(key))
    )
    .map(({ row }) => ({ row, error: "errors.validation" }));
  return { rows, errors };
}

module.exports = { encode, decode, LIMIT };
