/** Discover declared resources; rewrite only files actually downloaded. No script execution. */
const path = require("node:path").posix;
const { safeUrl } = require("./http");

function absolute(value, base) {
  if (!value || /^(#|data:|blob:|javascript:|mailto:|tel:)/i.test(value.trim())) return null;
  try {
    return safeUrl(value, base).href;
  } catch {
    return null;
  }
}
function relative(file, target) {
  return (path.relative(path.dirname(file), target) || path.basename(target))
    .split("/")
    .map(segment => encodeURIComponent(segment))
    .join("/");
}
function css(text, visit, libraries) {
  const values = libraries.postcssValueParser;
  const parsed = values(text);
  parsed.walk(node => {
    if (node.type !== "function" || node.value.toLowerCase() !== "url") return;
    const child = node.nodes.find(x => x.type === "string" || x.type === "word");
    if (child) child.value = visit(child.value, "asset");
    return false;
  });
  return parsed
    .toString()
    .replace(/(@import\s+)(["'])([^"']+)\2/gi, (_, prefix, quote, url) => prefix + quote + visit(url, "css") + quote);
}
async function javascript(text, visit, libraries) {
  const lexer = libraries.esModuleLexer;
  await lexer.init;
  let imports;
  try {
    [imports] = lexer.parse(text);
  } catch {
    return text;
  }
  for (const ref of imports.reverse()) {
    if (!ref.n || ref.d === -2 || !/^(\.|\/|https?:)/.test(ref.n)) continue;
    let result = visit(ref.n, "js");
    if (result !== ref.n && !/^(\.|\/|https?:)/.test(result)) result = "./" + result;
    const replacement = ref.d >= 0 ? JSON.stringify(result) : result;
    text = text.slice(0, ref.s) + replacement + text.slice(ref.e);
  }
  return text;
}
async function html(text, visit, rewrite, libraries) {
  const { parseDocument } = libraries.htmlparser2;
  const serialize = libraries.domSerializer.default;
  const doc = parseDocument(text, { decodeEntities: true });
  const nodes = [];
  const stack = [...doc.children].reverse();
  while (stack.length) {
    const item = stack.pop();
    nodes.push(item);
    if (item.children) stack.push(...item.children.slice().reverse());
  }
  const baseNode = nodes.find(x => x.name === "base" && x.attribs?.href);
  if (baseNode) visit(baseNode.attribs.href, "base");
  for (const node of nodes) {
    const attrs = node.attribs;
    if (!attrs) continue;
    let changed = false;
    function attr(name, kind) {
      if (!attrs[name]) return;
      const next = visit(attrs[name], kind);
      changed ||= next !== attrs[name];
      attrs[name] = next;
    }
    if (node.name === "base") {
      if (rewrite) {
        delete attrs.href;
        delete attrs.target;
      }
      continue;
    }
    if (["a", "area"].includes(node.name)) attr("href", "page");
    if (node.name === "script") attr("src", "js");
    if (node.name === "link") {
      const rel = String(attrs.rel || "").toLowerCase();
      if (/(stylesheet|icon|preload|modulepreload)/.test(rel))
        attr(
          "href",
          /stylesheet/.test(rel) || attrs.as === "style"
            ? "css"
            : /modulepreload/.test(rel) || attrs.as === "script"
              ? "js"
              : "asset"
        );
      else if (rewrite) attr("href", "link");
    }
    if (["img", "source", "video", "audio", "track", "embed", "input"].includes(node.name)) attr("src", "asset");
    if (node.name === "video") attr("poster", "asset");
    if (node.name === "object") attr("data", "asset");
    if (["iframe", "frame"].includes(node.name)) attr("src", "page");
    if (rewrite && node.name === "form") attr("action", "link");
    if (attrs.srcset && !attrs.srcset.includes("data:"))
      attrs.srcset = attrs.srcset
        .split(",")
        .map(value => {
          const [url, ...rest] = value.trim().split(/\s+/);
          return [visit(url, "asset"), ...rest].join(" ");
        })
        .join(", ");
    if (attrs.style) attrs.style = css(attrs.style, visit, libraries);
    if (node.name === "style")
      for (const child of node.children || [])
        if (child.type === "text") child.data = css(child.data, visit, libraries);
    if (node.name === "script" && attrs.type === "module" && !attrs.src)
      for (const child of node.children || [])
        if (child.type === "text") child.data = await javascript(child.data, visit, libraries);
    if (rewrite && changed) {
      delete attrs.integrity;
      delete attrs.crossorigin;
    }
  }
  return serialize(doc, { encodeEntities: "utf8" });
}
async function transform(text, kind, base, file, files = null, libraries) {
  const refs = [];
  let actualBase = base;
  const visit = (value, type) => {
    if (type === "base") {
      actualBase = absolute(value, base) || base;
      return value;
    }
    const url = absolute(value, actualBase);
    if (!url) return value;
    refs.push({ url, kind: type });
    if (!files) return value;
    if (new URL(url).origin !== new URL(base).origin)
      return /^(https?:|\/\/)/i.test(value) ? value : new URL(value, actualBase).href;
    const target = files.get(url);
    const hash = (() => {
      try {
        return new URL(value, actualBase).hash;
      } catch {
        return "";
      }
    })();
    return (target ? relative(file, target) : url) + hash;
  };
  const output =
    kind === "page"
      ? await html(text, visit, !!files, libraries)
      : kind === "css"
        ? css(text, visit, libraries)
        : kind === "js"
          ? await javascript(text, visit, libraries)
          : text;
  return { text: output, refs };
}
function matchesRobotsPath(rule, url) {
  const anchored = rule.endsWith("$");
  const [prefix, ...parts] = (anchored ? rule.slice(0, -1) : rule).split("*");
  if (!parts.length) return anchored ? url === prefix : url.startsWith(prefix);
  if (!url.startsWith(prefix)) return false;
  const suffix = anchored ? parts.pop() : "";
  if (!url.endsWith(suffix)) return false;
  const end = url.length - suffix.length;
  let position = prefix.length;
  for (const part of parts) {
    const next = url.indexOf(part, position);
    if (next < 0) return false;
    position = next + part.length;
    if (position > end) return false;
  }
  return position <= end;
}
function robotsChecker(text, agent = "quangit-websitecrawler") {
  const groups = [];
  let group = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("#")[0].trim(),
      sep = line.indexOf(":");
    if (sep < 0) continue;
    const key = line.slice(0, sep).trim().toLowerCase(),
      value = line.slice(sep + 1).trim();
    if (key === "user-agent") {
      if (!group || group.rules.length) {
        group = { agents: [], rules: [] };
        groups.push(group);
      }
      group.agents.push(value.toLowerCase());
    } else if (group && ["allow", "disallow"].includes(key) && value)
      group.rules.push({ allow: key === "allow", path: value });
  }
  const groupsByRank = groups.map(group => ({
    rules: group.rules,
    rank: group.agents.reduce((rank, a) => Math.max(rank, a === "*" ? 0 : agent.includes(a) ? a.length : -1), -1)
  }));
  const best = groupsByRank.reduce((rank, group) => Math.max(rank, group.rank), -1);
  const rules = groupsByRank.filter(x => x.rank === best && best >= 0).flatMap(group => group.rules);
  return url => {
    const parsed = new URL(url);
    const target = parsed.pathname + parsed.search;
    let match = { length: -1, allow: true };
    for (const rule of rules) {
      if (
        (rule.path.length > match.length || (rule.path.length === match.length && rule.allow)) &&
        matchesRobotsPath(rule.path, target)
      )
        match = { length: rule.path.length, allow: rule.allow };
    }
    return match.allow;
  };
}
function robotsAllowed(text, url, agent) {
  return robotsChecker(text, agent)(url);
}
module.exports = { absolute, relative, transform, robotsAllowed, robotsChecker, rewriteCss: css };
