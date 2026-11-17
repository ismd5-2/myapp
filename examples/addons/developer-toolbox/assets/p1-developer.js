/* Developer Toolbox P1 developer and text tools, no shell/SQL execution. */
(function (global) {
  "use strict";
  const gitMemo = Object.freeze([
    ["status", "git status --short", "Working tree"],
    ["log", "git log --oneline --graph -15", "Recent history"],
    ["diff", "git diff --check", "Whitespace errors"],
    ["branch", "git branch --show-current", "Current branch"],
    ["switch", "git switch -c feature-name", "New feature branch"],
    ["fetch", "git fetch --prune origin", "Update remote refs"],
    ["restore", "git restore --staged path/to/file", "Unstage file"],
    ["rebase", "git rebase origin/main", "Rebase (review conflicts)"],
    ["stash", "git stash push -u -m work-in-progress", "Save uncommitted changes"],
    ["show", "git show --stat HEAD", "Inspect commit"],
    ["bisect", "git bisect start", "Regression search"],
    ["reflog", "git reflog --date=iso -10", "Find older HEAD"]
  ]);
  const regexCheatsheet = Object.freeze([
    ["^", "Start of input"],
    ["$", "End of input"],
    [".", "Any character except newline without s"],
    ["\\d", "ASCII digit"],
    ["\\w", "Word character"],
    ["\\s", "Whitespace"],
    ["[abc]", "Character class"],
    ["[^abc]", "Negated class"],
    ["?", "Optional"],
    ["*", "Zero or more"],
    ["+", "One or more"],
    ["{m,n}", "Repetition range"],
    ["(?:x)", "Noncapturing group"],
    ["(?<name>x)", "Named group"],
    ["(?=x)", "Positive lookahead"],
    ["(?!x)", "Negative lookahead"],
    ["(?<=x)", "Positive lookbehind"],
    ["(?<!x)", "Negative lookbehind"],
    ["\\b", "Word boundary"],
    ["|", "Alternation"],
    ["g", "Global"],
    ["i", "Ignore case"],
    ["m", "Multiline"],
    ["s", "Dot all"],
    ["u", "Unicode"]
  ]);
  function chmod(value) {
    const text = String(value).trim();
    if (!/^[0-7]{3,4}$/.test(text)) throw Error("Use 3 or 4 octal digits, e.g. 755 or 4755.");
    const digits = text.length === 3 ? "0" + text : text,
      bytes = [...digits].map(Number);
    const symbolic = bytes
      .slice(1)
      .map((mode, i) => {
        let str = (mode & 4 ? "r" : "-") + (mode & 2 ? "w" : "-") + (mode & 1 ? "x" : "-");
        if (i === 0 && bytes[0] & 4) str = str.slice(0, 2) + (mode & 1 ? "s" : "S");
        if (i === 1 && bytes[0] & 2) str = str.slice(0, 2) + (mode & 1 ? "s" : "S");
        if (i === 2 && bytes[0] & 1) str = str.slice(0, 2) + (mode & 1 ? "t" : "T");
        return str;
      })
      .join("");
    return {
      octal: digits,
      symbolic,
      ls: "-" + symbolic,
      warning: bytes[0] ? "Special setuid/setgid/sticky bits enabled. Review security." : ""
    };
  }
  function sqlFormat(text) {
    if (typeof text !== "string" || text.length > 100000) throw Error("SQL input exceeds 100 KB.");
    if (/\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.test(text))
      throw Error("SQL dollar-quoted strings require a dialect-aware parser; refusing unsafe formatting.");
    // Lexer retains literals, quoted identifiers and SQL comments as atomic tokens.
    // No token is executed, evaluated or treated as HTML.
    const tokens = [];
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (text.startsWith("--", i)) {
        let j = text.indexOf("\n", i);
        if (j < 0) j = text.length;
        tokens.push(text.slice(i, j));
        i = j;
        continue;
      }
      if (text.startsWith("/*", i)) {
        const j = text.indexOf("*/", i + 2);
        if (j < 0) throw Error("Unterminated block comment.");
        tokens.push(text.slice(i, j + 2));
        i = j + 2;
        continue;
      }
      if (c === "'" || c === '"' || c.charCodeAt(0) === 96) {
        const start = i,
          quote = c;
        i++;
        let closed = false;
        while (i < text.length) {
          if (text[i] === quote) {
            if (text[i + 1] === quote) {
              i += 2;
              continue;
            }
            i++;
            closed = true;
            break;
          }
          if (text[i] === "\\" && i + 1 < text.length) {
            i += 2;
            continue;
          }
          i++;
        }
        if (!closed) throw Error("Unterminated SQL quote.");
        tokens.push(text.slice(start, i));
        continue;
      }
      if (/[(),;]/.test(c)) {
        tokens.push(c);
        i++;
        continue;
      }
      const match = text.slice(i).match(/^[A-Za-z_][\w$]*|^[^\s(),;]+/);
      if (!match) throw Error("Unrecognized SQL token.");
      tokens.push(match[0]);
      i += match[0].length;
    }
    let out = "",
      indent = 0;
    const newline = () => {
      out = out.replace(/[ \t]+$/, "");
      if (!out.endsWith("\n")) out += "\n";
      out += "  ".repeat(indent);
    };
    const breakers = new Set([
      "SELECT",
      "FROM",
      "WHERE",
      "GROUP",
      "ORDER",
      "HAVING",
      "LIMIT",
      "OFFSET",
      "JOIN",
      "LEFT",
      "RIGHT",
      "INNER",
      "OUTER",
      "FULL",
      "ON",
      "UNION",
      "UPDATE",
      "INSERT",
      "DELETE",
      "VALUES",
      "SET",
      "RETURNING"
    ]);
    for (const token of tokens) {
      const upper = token.toUpperCase();
      if (token === "(") {
        out = out.trimEnd() + " (";
        indent++;
        newline();
      } else if (token === ")") {
        indent = Math.max(0, indent - 1);
        newline();
        out += ")";
      } else if (token === ",") {
        out = out.trimEnd() + ", ";
        if (indent > 0) newline();
      } else if (token === ";") {
        out = out.trimEnd() + ";";
        newline();
      } else if (breakers.has(upper)) {
        if (out.trim()) newline();
        out += upper + " ";
      } else if (/^--|^\/\*/.test(token)) {
        if (out.trim()) newline();
        out += token;
        newline();
      } else out += (out && !/[\s(]$/.test(out) ? " " : "") + token;
    }
    return out.trim() + "\n";
  }
  function diffText(before, after) {
    if (typeof before !== "string" || typeof after !== "string" || before.length + after.length > 250000)
      throw Error("Text diff too large.");
    const a = before.replace(/\r\n?/g, "\n").split("\n"),
      b = after.replace(/\r\n?/g, "\n").split("\n");
    if (a.length * b.length > 750000) throw Error("Text diff complexity bound exceeded.");
    const n = a.length,
      m = b.length,
      dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const changes = [];
    let i = 0,
      j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) {
        changes.push({ type: "same", text: a[i] });
        i++;
        j++;
      } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) changes.push({ type: "add", text: b[j++] });
      else changes.push({ type: "remove", text: a[i++] });
    }
    return {
      changes,
      added: changes.filter(x => x.type === "add").length,
      removed: changes.filter(x => x.type === "remove").length,
      unified: changes.map(x => (x.type === "same" ? " " : x.type === "add" ? "+" : "-") + x.text).join("\n")
    };
  }
  function run(name, text, options = {}) {
    switch (name) {
      case "git-memo":
        return gitMemo.filter(x => x.join(" ").toLowerCase().includes(text.trim().toLowerCase()));
      case "regex-cheatsheet":
        return regexCheatsheet.filter(x => x.join(" ").toLowerCase().includes(text.trim().toLowerCase()));
      case "chmod-calculator":
        return chmod(text);
      case "sql-formatter":
        return sqlFormat(text);
      case "text-diff":
        return diffText(text, options.other || "");
      default:
        throw Error("Unknown developer utility.");
    }
  }
  const api = { gitMemo, regexCheatsheet, chmod, sqlFormat, diffText, run };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxP1Dev = api;
})(typeof globalThis === "object" ? globalThis : self);
