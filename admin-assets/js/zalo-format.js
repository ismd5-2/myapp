"use strict";
// Shared by the Admin preview and the server. Markup never enters the DOM or the provider request.
(() => {
  const colors = { red: "db342e", orange: "f27806", yellow: "f7b503", green: "15a85f", black: "050a19" };
  const sizes = [13, 15, 18, 20];
  const tags = /^(?:b|strong|i|em|u|s|del|strike|h[1-6]|ul|ol|li|p|div)$/;
  const base = { b: "b", strong: "b", i: "i", em: "i", s: "s", del: "s", strike: "s", u: "u" };
  function fail(key) {
    throw new Error(key);
  }
  function apply(st, code, enabled = true) {
    const family = /^(c_|f_|lst_)/.exec(code)?.[0];
    const rest = st.filter(v => (family ? !v.startsWith(family) : v !== code));
    return enabled ? [...rest, code].sort() : rest;
  }
  function property(st, key, value) {
    if (key === "color") {
      const color = Object.hasOwn(colors, value) ? colors[value] : /^#[\da-f]{6}$/.test(value) ? value.slice(1) : "";
      if (Object.values(colors).includes(color)) return apply(st, "c_" + color);
    }
    if (key === "font-size" && sizes.some(size => value === size + "px")) return apply(st, "f_" + value.slice(0, -2));
    if (key === "font-weight" && /^(normal|bold|400|700)$/.test(value))
      return apply(st, "b", value === "bold" || value === "700");
    if (key === "font-style" && /^(normal|italic)$/.test(value)) return apply(st, "i", value === "italic");
    if (
      key === "text-decoration" &&
      /^(none|underline|line-through|underline line-through|line-through underline)$/.test(value)
    )
      return apply(apply(st, "s", value.includes("line-through")), "u", value.includes("underline"));
    fail("htmlStyle");
  }
  function attributes(st, source) {
    let rest = source.trim().toLowerCase(),
      seen = new Set();
    while (rest) {
      const m = /^(style|color)\s*=\s*(?:"([^"]*)"|'([^']*)')(?:\s+|$)/.exec(rest);
      if (!m || seen.has(m[1])) fail("htmlAttribute");
      seen.add(m[1]);
      const value = (m[2] ?? m[3]).trim();
      if (m[1] === "color") st = property(st, "color", value);
      else {
        for (const item of value.replace(/;$/, "").split(";")) {
          const prop = /^\s*([a-z-]+)\s*:\s*([a-z0-9# -]+?)\s*$/.exec(item);
          if (!prop) fail("htmlStyle");
          st = property(st, prop[1], prop[2]);
        }
      }
      rest = rest.slice(m[0].length);
    }
    return st;
  }
  function pack(text, marks) {
    const runs = [];
    for (let i = 0; i < text.length; i++) {
      const st = marks[i];
      if (!st?.length) continue;
      const last = runs.at(-1);
      if (last && last.start + last.len === i && last.st.join() === st.join()) last.len++;
      else runs.push({ start: i, len: 1, st });
    }
    if (runs.length > 32) fail("styleLimit");
    return runs.length ? { text, text_styles: runs } : { text };
  }
  function html(source, channel = "zalo") {
    const stack = [{ tag: "", st: [] }],
      marks = [];
    let text = "",
      line = false;
    const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
    for (const [token] of source.matchAll(/<[^<>]*>|[<>]|[^<>]+/g)) {
      if (token[0] !== "<") {
        if (token === ">" || /&(?!amp;|lt;|gt;|quot;|#39;)/.test(token)) fail("htmlSyntax");
        const value = token.replace(/&(amp|lt|gt|quot|#39);/g, key => entities[key]);
        if (line && text && !text.endsWith("\n") && !value.startsWith("\n")) {
          text += "\n";
          marks.push([]);
        }
        line = false;
        text += value;
        for (let i = 0; i < value.length; i++) marks.push(stack.at(-1).st);
        continue;
      }
      const m = /^<(\/?)([a-z][a-z0-9]*)(\s+[^<>]*)?>$/i.exec(token);
      if (!m) fail("htmlSyntax");
      const tag = m[2].toLowerCase(),
        attrs = m[3] || "";
      if (!tags.test(tag)) fail("htmlTag");
      if (channel === "telegram") {
        if (!base[tag] && !["p", "div"].includes(tag)) fail("htmlTag");
        if (attrs.trim()) fail("htmlAttribute");
      }
      if (/^(p|div|li|ul|ol|h[1-6])$/.test(tag)) line = true;
      if (m[1]) {
        if (attrs.trim() || stack.at(-1).tag !== tag) fail("htmlSyntax");
        stack.pop();
        continue;
      }
      if (stack.length > 32) fail("htmlSyntax");
      let st = stack.at(-1).st;
      if (base[tag]) st = apply(st, base[tag]);
      if (tag.startsWith("h")) {
        st = apply(st, "b");
        if (Number(tag[1]) <= 4) st = apply(st, tag === "h1" ? "f_20" : "f_18");
      }
      if (tag === "li") {
        const parent = stack.findLast(v => v.tag === "ol" || v.tag === "ul");
        if (!parent) fail("htmlSyntax");
        st = apply(st, parent.tag === "ol" ? "lst_2" : "lst_1");
      }
      stack.push({ tag, st: attributes(st, attrs) });
    }
    if (stack.length !== 1) fail("htmlSyntax");
    if (!text.trim()) fail("emptyText");
    return pack(text, marks);
  }
  // Markdown stays in parse_mode for delivery. This preview covers the common inline and block forms.
  function markdown(source) {
    const marks = [],
      map = { "**": "b", __: "b", "*": "i", _: "i", "~~": "s", underline: "u", big: "f_18" };
    let text = "";
    function append(value, st) {
      text += value;
      for (let i = 0; i < value.length; i++) marks.push(st);
    }
    function inline(part, st, depth = 0) {
      if (depth > 12) return append(part, st);
      let offset = 0;
      const pattern =
        /\\(.)|\x60([^\x60]+)\x60|\{(red|orange|yellow|green|big|underline)\}(.+?)\{\/\3\}|(\*{1,3}|_{1,3}|~~)(.+?)\5/g;
      for (const m of part.matchAll(pattern)) {
        append(part.slice(offset, m.index), st);
        if (m[1] || m[2]) append(m[1] || m[2], st);
        else {
          const key = m[3] || m[5];
          const next = colors[key]
            ? apply(st, "c_" + colors[key])
            : map[key]
              ? apply(st, map[key])
              : apply(apply(st, "b"), "i");
          inline(m[4] || m[6], next, depth + 1);
        }
        offset = m.index + m[0].length;
      }
      append(part.slice(offset), st);
    }
    for (const [i, row] of source.split("\n").entries()) {
      if (i) append("\n", []);
      const heading = /^(#{1,4})\s+/.exec(row);
      inline(
        heading ? row.slice(heading[0].length) : row,
        heading ? (heading[1].length === 1 ? ["b", "f_18"] : ["b"]) : []
      );
    }
    return pack(text, marks);
  }
  const api = { colors, sizes, html, markdown, pack, apply };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.ZaloFormat = api;
})();
