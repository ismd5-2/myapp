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
  const basicFields = Object.freeze([
    ["worker_processes", "", "auto"],
    ["worker_connections", "events", "512"],
    ["keepalive_timeout", "http", "75s"],
    ["gzip", "http", "off"],
    ["gzip_min_length", "http", "20"],
    ["gzip_comp_level", "http", "1"],
    ["client_max_body_size", "http", "1m"],
    ["server_names_hash_bucket_size", "http", "64"],
    ["client_header_buffer_size", "http", "1k"],
    ["client_body_buffer_size", "http", "8k/16k"]
  ]);
  function basicStructure(value) {
    const statements = [],
      blocks = [],
      stack = [];
    let offset = 0,
      words = [];
    for (const token of tokens(value)) {
      const start = value.indexOf(token.text, offset);
      if (start < 0) throw new Error("invalid_token");
      offset = start + token.text.length;
      if (token.kind === "comment") continue;
      if (token.kind === "word") words.push({ ...token, start });
      else if (token.kind === "{") {
        if (!words.length) throw new Error("invalid_block");
        const block = { name: words[0].text, parent: stack.at(-1), start, end: null };
        blocks.push(block);
        stack.push(block);
        words = [];
      } else if (token.kind === "}") {
        if (words.length || !stack.length) throw new Error("unbalanced_brace");
        stack.pop().end = start;
      } else if (token.kind === ";") {
        if (!words.length) throw new Error("invalid_directive");
        statements.push({
          name: words[0].text,
          value: words
            .slice(1)
            .map(x => x.text)
            .join(" "),
          parent: stack.at(-1),
          start: words[0].start,
          end: offset
        });
        words = [];
      }
    }
    if (stack.length || words.length) throw new Error("unbalanced_config");
    return { statements, blocks };
  }
  function basicConfig(value, changes) {
    const { statements, blocks } = basicStructure(value),
      edits = [],
      result = [];
    if (changes && Object.keys(changes).some(key => !basicFields.some(([name]) => name === key)))
      throw new Error("invalid_directive");
    for (const [name, context, fallback] of basicFields) {
      const parents = context ? blocks.filter(x => x.name === context && !x.parent) : [undefined];
      const parent = parents[0],
        found = statements.filter(x => x.name === name && x.parent === parent);
      const editable = parents.length === 1 && found.length <= 1;
      result.push({ name, context, fallback, value: found[0]?.value || "", editable });
      if (!changes || changes[name] === undefined || changes[name] === "") continue;
      if (!editable || typeof changes[name] !== "string") throw new Error("ambiguous_directive");
      const next = changes[name].trim();
      const valid =
        name === "gzip"
          ? /^(on|off)$/.test(next)
          : name === "worker_processes"
            ? /^(auto|[1-9][0-9]{0,4})$/.test(next)
            : name === "gzip_comp_level"
              ? /^[1-9]$/.test(next)
              : name === "keepalive_timeout"
                ? /^[0-9]{1,7}[smh]?(?: [0-9]{1,7}[smh]?)?$/.test(next)
                : /^(?:0|[1-9][0-9]{0,8})[kKmMgG]?$/.test(next) &&
                  (!["worker_connections", "server_names_hash_bucket_size"].includes(name) ||
                    /^[1-9][0-9]{0,8}$/.test(next));
      if (!valid) throw new Error("invalid_value:" + name);
      const text = name + " " + next + ";";
      edits.push(
        found.length
          ? { start: found[0].start, end: found[0].end, text }
          : {
              start: parent?.end ?? value.length,
              end: parent?.end ?? value.length,
              text: "\n" + (parent ? "    " : "") + text + "\n"
            }
      );
    }
    let content = value;
    for (const edit of edits.sort((a, b) => b.start - a.start))
      content = content.slice(0, edit.start) + edit.text + content.slice(edit.end);
    return { fields: result, content };
  }
  return Object.freeze({ tokens, formatConfig, formatLog, formatLogs, basicConfig });
});
