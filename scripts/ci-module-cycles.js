"use strict";

// Inspect immutable Git objects. Never import code from the revisions being reviewed.
const { execFileSync } = require("node:child_process");
const path = require("node:path").posix;
const ts = require("typescript");

function git(cwd, args, input) {
  return execFileSync("git", args, { cwd, input, maxBuffer: 128 * 1024 * 1024, timeout: 30000 });
}

function source(name) {
  return (
    /^(?:[^/]+|(?:services|models|routers|middleware|config|locales|scripts|admin-assets\/js|public\/js|examples\/addons)\/.+)\.[cm]?[jt]sx?$/.test(
      name
    ) &&
    !/(?:^|\/)(?:vendor|node_modules|dist|build|tests?|fixtures)(?:\/|$)|(?:\.min|-vendor|\.test|\.d)\.[^.]+$/.test(
      name
    )
  );
}

function tree(cwd, sha) {
  const files = new Map();
  for (const record of git(cwd, ["ls-tree", "-r", "-z", sha]).toString().split("\0")) {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/s.exec(record);
    if (match) files.set(match[2], match[1]);
  }
  return files;
}

function imports(name, code) {
  const refs = [];
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, false);
  const add = (node, common) => {
    if (node && ts.isStringLiteral(node) && /^\.\.?\//.test(node.text))
      refs.push({ spec: node.text, common, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });
  };
  // A local loader is not Node's require.
  const localLoader = file.statements.some(
    stmt =>
      stmt.name?.text === "require" ||
      (ts.isVariableStatement(stmt) && stmt.declarationList.declarations.some(d => d.name.text === "require")) ||
      (ts.isImportDeclaration(stmt) &&
        (stmt.importClause?.name?.text === "require" ||
          stmt.importClause?.namedBindings?.name?.text === "require" ||
          stmt.importClause?.namedBindings?.elements?.some(e => e.name.text === "require")))
  );
  // Only direct, unconditional calls during module initialization.
  function eager(expr) {
    if (localLoader) return;
    while (
      expr &&
      (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr) || ts.isParenthesizedExpression(expr))
    )
      expr = expr.expression;
    if (
      expr &&
      ts.isCallExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === "require" &&
      expr.arguments.length === 1
    )
      add(expr.arguments[0], true);
  }
  for (const stmt of file.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const clause = stmt.importClause;
      const bindings = clause?.namedBindings;
      if (
        clause?.isTypeOnly ||
        (!clause?.name &&
          bindings &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length &&
          bindings.elements.every(e => e.isTypeOnly))
      )
        continue;
      add(stmt.moduleSpecifier, false);
    } else if (ts.isExportDeclaration(stmt)) {
      const bindings = stmt.exportClause;
      if (
        stmt.isTypeOnly ||
        (bindings &&
          ts.isNamedExports(bindings) &&
          bindings.elements.length &&
          bindings.elements.every(e => e.isTypeOnly))
      )
        continue;
      add(stmt.moduleSpecifier, false);
    } else if (ts.isVariableStatement(stmt)) {
      for (const declaration of stmt.declarationList.declarations) eager(declaration.initializer);
    } else if (ts.isExpressionStatement(stmt)) {
      const expr = stmt.expression;
      if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.EqualsToken) eager(expr.right);
      else eager(expr);
    }
  }
  return refs;
}

function parseBlobs(cwd, revisions) {
  const pending = new Map();
  for (const files of revisions) {
    for (const [name, oid] of files) if (source(name)) pending.set(oid + path.extname(name), { name, oid });
  }
  const cache = new Map();
  if (!pending.size) return cache;
  const input = [...pending.values()].map(item => item.oid + "\n").join("");
  const data = git(cwd, ["cat-file", "--batch"], input);
  let pos = 0;
  for (const [key, { name, oid }] of pending) {
    const end = data.indexOf(10, pos);
    const [id, type, size] = data.toString("ascii", pos, end).split(" ");
    if (id !== oid || type !== "blob" || !/^\d+$/.test(size)) throw Error("Invalid Git blob");
    pos = end + 1 + Number(size);
    if (data[pos] !== 10) throw Error("Incomplete Git blob");
    const code = data.toString("utf8", end + 1, pos++);
    cache.set(key, /\b(?:require|import|export)\b/.test(code) ? imports(name, code) : []);
  }
  return cache;
}

function resolve(files, from, { spec, common }) {
  const target = path.join(path.dirname(from), spec);
  if (files.has(target)) return target;
  if (target.startsWith("../")) return;
  if (common) {
    if (!spec.endsWith("/") && files.has(target + ".js")) return target + ".js";
    if ([".json", ".node", "/package.json"].some(s => files.has(target + s))) return;
    return target + "/index.js";
  }
  // Native ESM needs an exact path. Avoid guessing TS aliases or build-time rewrites.
  if (/\.[cm]?tsx?$/.test(from) && !path.extname(target)) {
    const matches = [".ts", ".tsx", ".js", "/index.ts", "/index.js"].filter(s => files.has(target + s));
    if (matches.length === 1) return target + matches[0];
  }
}

function graph(files, cache, renames = new Map()) {
  const edges = new Map();
  for (const [name, oid] of files) {
    if (!source(name)) continue;
    const deps = new Map();
    for (const ref of cache.get(oid + path.extname(name))) {
      const target = resolve(files, name, ref);
      if (target && files.has(target) && source(target)) deps.set(renames.get(target) || target, ref.line);
    }
    edges.set(renames.get(name) || name, deps);
  }
  return edges;
}

function returnPath(graph, start, goal) {
  const parent = new Map([[start, null]]);
  const queue = [start];
  for (const file of queue) {
    if (file === goal) {
      const result = [];
      for (let at = goal; at !== null; at = parent.get(at)) result.push(at);
      return result.reverse();
    }
    for (const next of graph.get(file).keys()) {
      if (parent.has(next)) continue;
      parent.set(next, file);
      queue.push(next);
    }
  }
}

function check(cwd, base, head, prHead) {
  const revisions = prHead === undefined ? [base, head] : [base, head, prHead];
  if (!revisions.every(sha => /^[0-9a-f]{40}$/.test(sha))) throw Error("Expected full Git SHAs");
  let ancestor = base;
  if (prHead === undefined) {
    ancestor = git(cwd, ["merge-base", base, head]).toString().trim();
  } else {
    const parents = git(cwd, ["show", "-s", "--format=%P", head]).toString().trim();
    if (parents !== `${base} ${prHead}`) throw Error("Merge candidate does not match the expected base and PR head");
  }
  const before = tree(cwd, ancestor);
  const after = tree(cwd, head);
  const names = git(cwd, ["diff", "--name-status", "-z", "-M", "--diff-filter=R", ancestor, head])
    .toString()
    .split("\0");
  const renames = new Map();
  for (let i = 0; i + 2 < names.length; i += 3) renames.set(names[i + 1], names[i + 2]);
  const cache = parseBlobs(cwd, [before, after]);
  const old = graph(before, cache, renames);
  const current = graph(after, cache);
  const cycles = [];
  for (const [from, deps] of current) {
    for (const [to, line] of deps) {
      if (old.get(from)?.has(to)) continue;
      const route = returnPath(current, to, from);
      if (route) cycles.push({ line, path: [from, ...route] });
    }
  }
  return { count: current.size, cycles };
}

if (require.main === module) {
  const { count, cycles } = check(process.cwd(), ...process.argv.slice(2));
  console.log("Module graph: %d source files, %d new cyclic dependencies", count, cycles.length);
  for (const item of cycles.slice(0, 10)) {
    const route = item.path.map(name => name.replace(/[^A-Za-z0-9_./@+-]/g, "_")).join(" -> ");
    console.log("::error title=New module cycle::Line %d in %s", item.line, route.slice(0, 900));
  }
  if (cycles.length) process.exitCode = 1;
}
module.exports = { check, imports, source };
