/** Read a bounded ZIP in memory. Nothing is executed or extracted during inspection. */
const yauzl = require("yauzl");
const semver = require("semver");
const crypto = require("crypto");
const AppError = require("../appError");
const coreVersion = require("../../package.json").version;
const MAX_ZIP = 2 * 1024 * 1024;
const MAX_EXPANDED = 4 * 1024 * 1024;
const PERMISSIONS = [
  "storage:own",
  "storage:large",
  "storage:shared",
  "notifications:own",
  "telegram:notify",
  "zalo:notify",
  "public:share",
  "network:outbound",
  "jobs:enqueue",
  "cron:manage"
];
const fail = () => new AppError(400, "addons.invalid_package");
function slug(value) {
  return typeof value === "string" && /^[a-z][a-z0-9-]{2,49}$/.test(value);
}
function key(value) {
  return (
    typeof value === "string" &&
    /^[a-zA-Z][a-zA-Z0-9_]{0,49}$/.test(value) &&
    !["constructor", "prototype", "__proto__"].includes(value)
  );
}
function filePath(value) {
  return (
    typeof value === "string" &&
    value.length < 180 &&
    /^[a-zA-Z0-9_./-]+$/.test(value) &&
    !value.startsWith("/") &&
    value.split("/").every(part => part && part !== "." && part !== ".." && part !== "node_modules")
  );
}
function nativeDefinition(input, id) {
  if (input === undefined) return undefined;
  if (!input || !filePath(input.entry) || !input.entry.endsWith(".js") || !Array.isArray(input.routes)) throw fail();
  if (input.routes.length > 8) throw fail();
  if (input.execution !== undefined && !["in_process", "process"].includes(input.execution)) throw fail();
  if (input.execution === "process" && input.homepage) throw fail();
  const prefixes = new Set();
  const routes = input.routes.map(route => {
    const prefix = route?.prefix;
    if (
      typeof prefix !== "string" ||
      !/^\/[a-z0-9/-]+$/.test(prefix) ||
      prefix.endsWith("/") ||
      prefix.includes("//") ||
      prefix.length > 150 ||
      prefixes.has(prefix) ||
      !key(route.export) ||
      typeof route.public !== "boolean" ||
      !(route.public
        ? prefix.startsWith("/share/") ||
          (/^\/addons\/[a-z][a-z0-9-]{2,49}$/.test(prefix) && !["/addons/catalog", "/addons/manage"].includes(prefix))
        : prefix === `/api/addons/${id}` ||
          prefix === `/api/addons/internet-tools/${id}` ||
          prefix.startsWith(`/api/addons/${id}/`))
    )
      throw fail();
    prefixes.add(prefix);
    return { prefix, export: route.export, public: route.public };
  });
  if (
    input.homepage !== undefined &&
    (!key(input.homepage) || !routes.some(route => route.public && route.export === input.homepage))
  )
    throw fail();
  return {
    entry: input.entry,
    routes,
    ...(input.execution ? { execution: input.execution } : {}),
    ...(input.homepage ? { homepage: input.homepage } : {})
  };
}
function i18nDefinition(input) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw fail();
  if (!input.locales || typeof input.locales !== "object" || Array.isArray(input.locales)) throw fail();
  const entries = Object.entries(input.locales);
  if (!entries.length || entries.length > 10) throw fail();
  const locales = {};
  const files = new Set();
  for (const [language, file] of entries) {
    if (
      require("../languageTags").canonical(language) !== language ||
      !filePath(file) ||
      !file.endsWith(".json") ||
      files.has(file)
    )
      throw fail();
    locales[language] = file;
    files.add(file);
  }
  const defaultLocale = input.default || entries[0][0];
  const fallback = input.fallback || defaultLocale;
  if (!Object.hasOwn(locales, defaultLocale) || !Object.hasOwn(locales, fallback)) throw fail();
  return { default: defaultLocale, fallback, locales };
}

function localeKeys(value, prefix = "", output = new Set()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw fail();
  for (const [name, child] of Object.entries(value)) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(name)) throw fail();
    const full = prefix ? `${prefix}.${name}` : name;
    if (child && typeof child === "object" && !Array.isArray(child)) localeKeys(child, full, output);
    else {
      if (typeof child !== "string" || child.length > 2000) throw fail();
      output.add(full);
      if (output.size > 500) throw fail();
    }
  }
  return output;
}

function validateLocales(files, definition) {
  if (!definition) return;
  const sets = new Map();
  for (const [language, file] of Object.entries(definition.locales)) {
    const content = files.get(file);
    if (!content || content.length > 128 * 1024) throw fail();
    let dictionary;
    try {
      dictionary = JSON.parse(content.toString("utf8"));
    } catch {
      throw fail();
    }
    sets.set(language, localeKeys(dictionary));
  }
  const base = sets.get(definition.default);
  if (!base?.size) throw fail();
  for (const keys of sets.values()) {
    if (keys.size !== base.size || [...base].some(key => !keys.has(key))) throw fail();
  }
}

function displayDefinition(input, addonId) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw fail();
  const paths = (values, pattern, maxEntries = 20) => {
    if (
      !Array.isArray(values) ||
      values.length > maxEntries ||
      new Set(values).size !== values.length ||
      values.some(value => !filePath(value) || !pattern.test(value))
    )
      throw fail();
    return values;
  };
  // Workbench has many independently lazy-loaded modules. Keep the legacy
  // 20-entry cap for other addons; ZIP entry/byte limits remain unchanged.
  const assets = paths(input.assets || [], /\.(js|css)$/, addonId === "developer-toolbox" ? 40 : 20);
  const publicAssets = paths(input.publicAssets || [], /\.(js|css)$/);
  const styles = paths(input.styles || [], /\.css$/);
  if (
    publicAssets.some(value => !assets.includes(value)) ||
    styles.some(value => !assets.includes(value)) ||
    (input.template !== undefined && (!filePath(input.template) || !input.template.endsWith(".ejs")))
  )
    throw fail();
  return { ...(input.template ? { template: input.template } : {}), assets, publicAssets, styles };
}
function workerCapabilityScan(files, definition) {
  if (definition.native) return;
  const visited = new Set();
  const queue = [definition.entry];
  const external = /require\s*\(\s*["'](?!\.{1,2}\/)[^"']+["']\s*\)/;
  const dynamic = /require\s*\(\s*(?!["'])/;
  const local = /require\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
  const resolveLocal = (from, target) => {
    const path = require("node:path");
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), target));
    for (const candidate of [base, base + ".js", base + "/index.js"])
      if (filePath(candidate) && files.has(candidate)) return candidate;
    throw fail();
  };
  while (queue.length) {
    const name = queue.shift();
    if (visited.has(name)) continue;
    visited.add(name);
    const content = files.get(name);
    if (!content || content.length > 1024 * 1024) throw fail();
    const source = content.toString("utf8");
    if (external.test(source) || dynamic.test(source)) throw fail();
    for (const match of source.matchAll(local)) queue.push(resolveLocal(name, match[1]));
  }
}

function limitDefinitions(input) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) throw fail();
  const names = new Set();
  return input.map(item => {
    if (
      !item ||
      !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(item.key || "") ||
      ["constructor", "prototype", "__proto__"].includes(item.key) ||
      names.has(item.key) ||
      !Number.isSafeInteger(item.default) ||
      item.default < 0 ||
      (item.adminDefault !== undefined && (!Number.isSafeInteger(item.adminDefault) || item.adminDefault < 0)) ||
      (item.label !== undefined && (typeof item.label !== "string" || item.label.length > 200)) ||
      !["bytes", "MiB", "ms", "count", "seconds"].includes(item.unit)
    )
      throw fail();
    names.add(item.key);
    return {
      key: item.key,
      ...(item.label === undefined ? {} : { label: item.label }),
      unit: item.unit,
      default: item.default,
      ...(item.adminDefault !== undefined ? { adminDefault: item.adminDefault } : {})
    };
  });
}
// A historical version can be compared or backed up even after a core upgrade.
// Loading, installing or rolling back a package always requires a compatible core.
function compatible(definition) {
  return semver.satisfies(coreVersion, definition.core);
}
function manifest(input, { metadataOnly = false } = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    input.apiVersion !== 1 ||
    !slug(input.id) ||
    !semver.valid(input.version) ||
    !semver.validRange(input.core) ||
    (!metadataOnly && !compatible(input)) ||
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 100 ||
    !filePath(input.entry) ||
    !input.entry.endsWith(".js") ||
    !filePath(input.ui) ||
    !input.ui.endsWith(".js") ||
    !["user", "moderator", "admin"].includes(input.access) ||
    !Array.isArray(input.permissions) ||
    input.permissions.length > 5 ||
    input.permissions.some(value => !PERMISSIONS.includes(value)) ||
    (input.permissions.includes("storage:large") && !input.permissions.includes("storage:own")) ||
    (input.permissions.some(value =>
      ["jobs:enqueue", "cron:manage", "telegram:notify", "zalo:notify"].includes(value)
    ) &&
      input.native === undefined) ||
    new Set(input.permissions).size !== input.permissions.length
  )
    throw fail();
  const dataVersion = input.dataVersion === undefined ? 1 : Number(input.dataVersion);
  if (!Number.isInteger(dataVersion) || dataVersion < 1 || dataVersion > 1000000) throw fail();
  const dataCompatibility = input.dataCompatibility === undefined ? [dataVersion] : input.dataCompatibility;
  if (
    !Array.isArray(dataCompatibility) ||
    !dataCompatibility.length ||
    dataCompatibility.length > 20 ||
    dataCompatibility.some(value => !Number.isInteger(value) || value < 1 || value > 1000000) ||
    new Set(dataCompatibility).size !== dataCompatibility.length ||
    !dataCompatibility.includes(dataVersion)
  )
    throw fail();
  const fields = input.settings || [];
  if (!Array.isArray(fields) || fields.length > 20) throw fail();
  const names = new Set();
  const settings = fields.map(field => {
    if (
      !field ||
      !key(field.key) ||
      names.has(field.key) ||
      !["string", "boolean", "number"].includes(field.type) ||
      typeof field.label !== "string" ||
      !field.label ||
      field.label.length > 100
    )
      throw fail();
    names.add(field.key);
    const clean = { key: field.key, type: field.type, label: field.label, default: field.default };
    validateSetting(clean, field.default);
    return clean;
  });
  return {
    apiVersion: 1,
    id: input.id,
    name: input.name.trim(),
    version: input.version,
    core: input.core,
    description: String(input.description || "").slice(0, 1000),
    entry: input.entry,
    ui: input.ui,
    access: input.access,
    permissions: input.permissions,
    dataVersion,
    dataCompatibility: [...dataCompatibility].sort((a, b) => a - b),
    settings,
    ...(input.mcp !== undefined ? { mcp: require("./mcp").parse(input.mcp) } : {}),
    ...(input.limits !== undefined ? { limits: limitDefinitions(input.limits) } : {}),
    ...(input.native !== undefined ? { native: nativeDefinition(input.native, input.id) } : {}),
    ...(input.display !== undefined ? { display: displayDefinition(input.display, input.id) } : {}),
    ...(input.i18n !== undefined ? { i18n: i18nDefinition(input.i18n) } : {})
  };
}
function validateSetting(field, value) {
  if (
    typeof value !== field.type ||
    (field.type === "string" && value.length > 2000) ||
    (field.type === "number" && !Number.isFinite(value))
  )
    throw new AppError(400, "addons.invalid_settings");
  return value;
}
function settings(definition, input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "addons.invalid_settings");
  if (Object.keys(input).some(name => !definition.settings.some(field => field.key === name)))
    throw new AppError(400, "addons.invalid_settings");
  return Object.fromEntries(
    definition.settings.map(field => [
      field.key,
      validateSetting(field, Object.hasOwn(input, field.key) ? input[field.key] : field.default)
    ])
  );
}
function decode(base64) {
  if (
    typeof base64 !== "string" ||
    base64.length > Math.ceil(MAX_ZIP / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  )
    throw fail();
  const data = Buffer.from(base64, "base64");
  if (!data.length || data.length > MAX_ZIP || data.toString("base64") !== base64) throw fail();
  return data;
}
async function inspect(buffer, { metadataOnly = false } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_ZIP || !buffer.length) throw fail();
  const files = new Map(),
    names = new Set();
  let total = 0,
    count = 0;
  await new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(fail());
      let ended = false;
      const rejectZip = () => {
        if (ended) return;
        ended = true;
        zip.close();
        reject(fail());
      };
      zip.on("error", rejectZip);
      zip.on("end", () => {
        if (!ended) {
          ended = true;
          resolve();
        }
      });
      zip.on("entry", entry => {
        const name = entry.fileName;
        const mode = (entry.externalFileAttributes >>> 16) & 0xf000;
        if (++count > 100 || entry.isEncrypted() || mode === 0xa000 || (mode && mode !== 0x8000 && mode !== 0x4000))
          return rejectZip();
        if (name.endsWith("/")) {
          if (!filePath(name.slice(0, -1))) return rejectZip();
          zip.readEntry();
          return;
        }
        if (
          !filePath(name) ||
          names.has(name.toLowerCase()) ||
          !/\.(js|json|css|ejs|md|txt)$/.test(name) ||
          entry.uncompressedSize > 1024 * 1024 ||
          total + entry.uncompressedSize > MAX_EXPANDED
        )
          return rejectZip();
        names.add(name.toLowerCase());
        total += entry.uncompressedSize;
        zip.openReadStream(entry, (err, stream) => {
          if (err) return rejectZip();
          const chunks = [];
          let bytes = 0;
          stream.on("error", rejectZip);
          stream.on("data", chunk => {
            bytes += chunk.length;
            if (bytes > entry.uncompressedSize || bytes > 1024 * 1024) {
              stream.destroy();
              rejectZip();
            } else chunks.push(chunk);
          });
          stream.on("end", () => {
            if (ended) return;
            files.set(name, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
  let definition;
  try {
    definition = manifest(JSON.parse(files.get("addon.json")?.toString("utf8") || ""), { metadataOnly });
  } catch (error) {
    throw error.i18nKey ? error : fail();
  }
  if (!files.has(definition.entry) || !files.has(definition.ui) || files.has("package.json")) throw fail();
  const referenced = [
    definition.native?.entry,
    definition.display?.template,
    ...(definition.display?.assets || []),
    ...Object.values(definition.i18n?.locales || {})
  ].filter(Boolean);
  if (referenced.some(name => !files.has(name))) throw fail();
  validateLocales(files, definition.i18n);
  workerCapabilityScan(files, definition);
  return {
    manifest: definition,
    files,
    digest: crypto.createHash("sha256").update(buffer).digest("hex"),
    contentDigest: contentDigest(files),
    bytes: buffer.length,
    archive: buffer
  };
}
function contentDigest(files) {
  const contentHash = crypto.createHash("sha256");
  for (const [name, content] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    contentHash.update(String(Buffer.byteLength(name)) + ":" + name + ":" + String(content.length) + ":");
    contentHash.update(content);
  }
  return contentHash.digest("hex");
}
// The archive has already passed inspect(). Require an exact match with its
// validated file set without compressing and inspecting the same bytes again.
async function verifyDirectory(directory, files) {
  const fs = require("node:fs/promises");
  const { O_RDONLY, O_NOFOLLOW } = require("node:fs").constants;
  const path = require("node:path");
  const mismatch = () => new AppError(503, "addons.package_mismatch");
  const pending = new Set(files.keys());
  const directories = new Set();
  for (const name of pending) {
    for (let i = name.indexOf("/"); i !== -1; i = name.indexOf("/", i + 1)) directories.add(name.slice(0, i));
  }
  async function visit(base, prefix) {
    if (!(await fs.lstat(base)).isDirectory()) throw mismatch();
    for (const entry of await fs.readdir(base, { withFileTypes: true })) {
      if (!prefix && entry.name === ".archive.zip" && entry.isFile()) continue;
      const name = prefix + entry.name;
      const absolute = path.join(base, entry.name);
      if (entry.isDirectory() && directories.has(name)) {
        await visit(absolute, name + "/");
        continue;
      }
      if (!entry.isFile() || !pending.delete(name)) throw mismatch();
      const expected = files.get(name);
      const file = await fs.open(absolute, O_RDONLY | O_NOFOLLOW);
      try {
        // One extra byte detects appended data and bounds reads on a corrupt replica.
        const actual = Buffer.allocUnsafe(expected.length + 1);
        let offset = 0;
        while (offset < actual.length) {
          const { bytesRead } = await file.read(actual, offset, actual.length - offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        if (offset !== expected.length || !actual.subarray(0, offset).equals(expected)) throw mismatch();
      } finally {
        await file.close();
      }
    }
  }
  await visit(directory, "");
  if (pending.size) throw mismatch();
}
async function archiveDirectory(directory) {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const { ZipFile } = require("yazl");
  const zip = new ZipFile();
  let count = 0,
    bytes = 0;
  async function collect(base, prefix = "") {
    for (const entry of await fs.readdir(base, { withFileTypes: true })) {
      if (entry.name === ".archive.zip") continue;
      const name = prefix + entry.name;
      if (!filePath(name)) throw fail();
      if (entry.isDirectory()) await collect(path.join(base, entry.name), name + "/");
      else {
        if (!entry.isFile() || ++count > 100) throw fail();
        const content = await fs.readFile(path.join(base, entry.name));
        bytes += content.length;
        if (content.length > 1024 * 1024 || bytes > MAX_EXPANDED) throw fail();
        zip.addBuffer(content, name);
      }
    }
  }
  await collect(directory);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  return result;
}
module.exports = {
  MAX_ZIP,
  PERMISSIONS,
  slug,
  key,
  filePath,
  compatible,
  contentDigest,
  manifest,
  settings,
  decode,
  inspect,
  verifyDirectory,
  archiveDirectory,
  workerCapabilityScan
};
