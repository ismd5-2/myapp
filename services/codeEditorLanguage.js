"use strict";
// Worker-only TypeScript host. Resolve imports from this immutable map. No config
// loaders, project plugins, executable source, or fallback to the server's disk.
const { parentPort, workerData } = require("node:worker_threads");

function analyze({ files, name, line, column, action, next }) {
  const ts = require("typescript");
  const fs = require("node:fs");
  const path = require("node:path");
  const options = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowJs: true,
    checkJs: true,
    jsx: ts.JsxEmit.Preserve,
    allowImportingTsExtensions: true,
    noEmit: true,
    types: [],
    skipLibCheck: true
  };
  const root = "/project/";
  const filename = root + name;
  const catalog = new Map(files.map(f => [root + f.path, f]));
  const scripts = new Map(files.map(f => [root + f.path, f.content]));
  const lib = "/typescript/lib.es5.d.ts";
  scripts.set(lib, fs.readFileSync(path.join(path.dirname(require.resolve("typescript")), "lib.es5.d.ts"), "utf8"));
  const host = {
    getCurrentDirectory: () => root,
    getCompilationSettings: () => options,
    getDefaultLibFileName: () => lib,
    getScriptFileNames: () => [...catalog.keys()],
    getScriptVersion: () => "1",
    getScriptSnapshot: key => (scripts.has(key) ? ts.ScriptSnapshot.fromString(scripts.get(key)) : undefined),
    fileExists: key => scripts.has(key),
    readFile: key => scripts.get(key),
    readDirectory: () => [],
    useCaseSensitiveFileNames: () => true
  };
  const service = ts.createLanguageService(host);
  const program = service.getProgram();
  const source = program.getSourceFile(filename);
  if (!source || line > source.getLineStarts().length) return { error: "project_position" };
  const start = source.getLineStarts()[line - 1];
  const position = start + column - 1;
  if (position > source.getLineEndOfPosition(start)) return { error: "project_position" };
  const diagnostics = [];
  let partial = false;
  const locate = (file, offset) => {
    const loc = file.getLineAndCharacterOfPosition(offset);
    const item = catalog.get(file.fileName);
    return { path: item.path, line: loc.line + 1, column: loc.character + 1, revision: item.revision };
  };
  for (const key of catalog.keys()) {
    const file = program.getSourceFile(key);
    if (!file) {
      partial = true;
      continue;
    }
    for (const problem of service.getSyntacticDiagnostics(key)) {
      partial = true;
      if (diagnostics.length < 100) diagnostics.push({ ...locate(file, problem.start ?? 0), code: problem.code });
    }
    for (const dep of file.imports || []) {
      if (!/^(?:\.{1,2}\/|\/|@\/|~\/|#)/.test(dep.text)) continue;
      const resolved = ts.resolveModuleName(dep.text, key, options, host).resolvedModule;
      if (!resolved || !catalog.has(resolved.resolvedFileName)) {
        partial = true;
        if (diagnostics.length < 100) diagnostics.push({ ...locate(file, dep.getStart()), code: 2307 });
      }
    }
  }
  const result = { partial, diagnostics, items: [] };
  if (action === "suggest") {
    const prefix = scripts
      .get(filename)
      .slice(start, position)
      .match(/[$\p{ID_Continue}]*$/u)[0];
    const info = service.getCompletionsAtPosition(filename, position, { includeCompletionsForModuleExports: false });
    const list = (info?.entries || []).filter(item => item.name.startsWith(prefix) && item.name !== prefix);
    result.prefix = prefix;
    result.total = list.length;
    result.items = list.slice(0, 80).map(({ name, kind }) => ({ name, kind }));
    return result;
  }
  if (action !== "rename") {
    const items =
      action === "definition"
        ? service.getDefinitionAtPosition(filename, position)
        : service.getReferencesAtPosition(filename, position);
    const visible = (items || []).filter(
      item =>
        catalog.has(item.fileName) && !(partial && action === "definition" && item.kind === ts.ScriptElementKind.alias)
    );
    result.total = visible.length;
    result.items = visible.slice(0, 400).map(item => locate(program.getSourceFile(item.fileName), item.textSpan.start));
    return result;
  }
  if (partial) return { error: "project_partial" };
  if (!ts.isIdentifierText(next, ts.ScriptTarget.ESNext) || ts.stringToToken(next) !== undefined)
    return { error: "project_name" };
  const rename = service.getRenameInfo(filename, position, { allowRenameOfImportPath: false });
  if (!rename.canRename || rename.fileToRename || rename.displayName === next) return { error: "project_symbol" };
  // Starting on an unaliased import otherwise renames only the local alias.
  // Start on the declaration when the symbol is unambiguous and spelled the same.
  const definitions = service.getDefinitionAtPosition(filename, position);
  const definition = definitions?.length === 1 ? definitions[0] : undefined;
  if (definition && !catalog.has(definition.fileName)) return { error: "project_symbol" };
  const declaration = definition && definition.name === rename.displayName ? definition : null;
  const locations = service.findRenameLocations(
    declaration?.fileName || filename,
    declaration?.textSpan.start ?? position,
    false,
    false,
    {
      providePrefixAndSuffixTextForRename: true
    }
  );
  if (!locations?.length || locations.length > 10000) return { error: "project_partial" };
  const checker = program.getTypeChecker();
  const edits = new Map();
  for (const item of locations) {
    const { fileName, textSpan, prefixText = "", suffixText = "" } = item;
    const file = program.getSourceFile(fileName);
    if (!file || !catalog.has(fileName)) return { error: "project_partial" };
    const token = ts.getTokenAtPosition(file, textSpan.start);
    if (
      !ts.isIdentifier(token) ||
      checker.resolveName(next, token, ts.SymbolFlags.Value | ts.SymbolFlags.Type | ts.SymbolFlags.Alias, false)
    )
      return { error: "project_symbol" };
    if (!edits.has(fileName)) edits.set(fileName, []);
    edits
      .get(fileName)
      .push({ start: textSpan.start, end: textSpan.start + textSpan.length, text: prefixText + next + suffixText });
  }
  const changes = [];
  for (const [key, parts] of edits) {
    const { path, revision, content } = catalog.get(key);
    const chunks = [],
      ranges = [];
    let cursor = 0;
    for (const { start, end, text } of parts.sort((a, b) => a.start - b.start)) {
      if (cursor > start || end > content.length) return { error: "project_partial" };
      chunks.push(content.slice(cursor, start), text);
      ranges.push([start, end]);
      cursor = end;
    }
    chunks.push(content.slice(cursor));
    changes.push({ path, revision, ranges, content: chunks.join("") });
  }
  return { changes };
}
if (workerData?.codeEditorLanguage) {
  try {
    const result = analyze(workerData);
    parentPort.postMessage({ ...result, heap: process.memoryUsage().heapUsed });
  } catch {
    parentPort.postMessage({ error: "project_failed" });
  }
}
