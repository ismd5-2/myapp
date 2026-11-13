"use strict";
((root, factory) => {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.QuangNginxText = api;
})(typeof window === "object" ? window : globalThis, () => {
  function tokens(value) {
    if (typeof value !== "string" || value.length > 196608) throw new Error("format_budget");
    const result = [];
    for (let i = 0; i < value.length;) {
      if (/\s/.test(value[i])) {
        i++;
        continue;
      }
      if (value[i] === "#") {
        const start = i;
        while (i < value.length && value[i] !== "\n") i++;
        result.push({ kind: "comment", text: value.slice(start, i).trimEnd() });
        continue;
      }
      if (";{}".includes(value[i])) {
        result.push({ kind: value[i], text: value[i++] });
        continue;
      }
      const start = i;
      let quote = "",
        variable = 0;
      while (i < value.length) {
        const c = value[i];
        if (c === "\\") {
          i = Math.min(value.length, i + 2);
          continue;
        }
        if (quote) {
          i++;
          if (c === quote) quote = "";
          continue;
        }
        if (i === start && (c === '"' || c === "'")) {
          quote = c;
          i++;
          continue;
        }
        if (c === "$" && value[i + 1] === "{") {
          variable++;
          i += 2;
          continue;
        }
        if (variable) {
          if (c === "}") variable--;
          i++;
          continue;
        }
        if (c === "{") {
          const quantifier = value.slice(i).match(/^\{\d+(?:,\d*)?\}/);
          if (quantifier) {
            i += quantifier[0].length;
            continue;
          }
        }
        if (/\s/.test(c) || ";{".includes(c)) break;
        i++;
      }
      if (quote || variable) throw new Error("unclosed_value");
      if (i === start) throw new Error("invalid_token");
      result.push({ kind: "word", text: value.slice(start, i) });
    }
    return result;
  }
  function formatConfig(value) {
    const output = [];
    let depth = 0,
      line = "";
    const flush = () => {
      if (line) output.push("    ".repeat(depth) + line);
      line = "";
    };
    for (const token of tokens(value)) {
      if (token.kind === "comment") {
        line += (line ? " " : "") + token.text;
        flush();
      } else if (token.kind === "{") {
        line += (line ? " " : "") + "{";
        flush();
        depth++;
      } else if (token.kind === "}") {
        flush();
        if (!depth) throw new Error("unbalanced_brace");
        depth--;
        output.push("    ".repeat(depth) + "}");
      } else if (token.kind === ";") {
        line += ";";
        flush();
      } else line += (line ? " " : "") + token.text;
    }
    flush();
    if (depth) throw new Error("unbalanced_brace");
    return output.join("\n") + (output.length ? "\n" : "");
  }
  function prettyJson(value) {
    const pending = [[value, 0]];
    let count = 0;
    while (pending.length) {
      const [item, depth] = pending.pop();
      if (++count > 2048 || depth > 10) return null;
      if (item && typeof item === "object") for (const child of Object.values(item)) pending.push([child, depth + 1]);
    }
    return JSON.stringify(value, null, 2);
  }
  function formatLog(line) {
    if (line.length > 16384) return line;
    try {
      const data = JSON.parse(line);
      if (data && typeof data === "object") {
        const pretty = prettyJson(data);
        if (pretty && pretty.length <= Math.min(32768, line.length * 4 + 256)) return pretty;
      }
    } catch {}
    const combined = line.match(/^(\S+ \S+ \S+ \[[^\]]+\]) ("(?:\\.|[^"\\])*") ([1-5]\d\d \S+)(.*)$/);
    if (combined)
      return (
        combined[1] +
        "\n  " +
        combined[2] +
        "\n  " +
        combined[3] +
        combined[4].replace(/ ("(?:\\.|[^"\\])*")/g, "\n  $1")
      );
    return line.replace(/, (?=(?:client|server|request|upstream|host|referrer):)/g, ",\n  ");
  }
  function formatLogs(lines, pretty = true) {
    const raw = lines.join("\n");
    if (!pretty) return { text: raw, limited: false };
    const output = [];
    let size = 0;
    for (const line of lines) {
      const formatted = formatLog(line);
      size += formatted.length + 2;
      if (size > 2097152) return { text: raw, limited: true };
      output.push(formatted);
    }
    return { text: output.join("\n\n"), limited: false };
  }
  return Object.freeze({ tokens, formatConfig, formatLog, formatLogs });
});
