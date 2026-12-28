/** Build trusted bundled utilities from checked-in source; no generated binary is required in Git. */
const fs = require("node:fs/promises");
const path = require("node:path");
const { ZipFile } = require("yazl");

const PUBLIC_EXAMPLES = new Set([
  "ai-voice-studio",
  "osint",
  "personal-notes",
  "photo-album",
  "personal-profile",
  "url-shortener",
  "file-manager",
  "food-order",
  "telegram-bot",
  "banking",
  "domain-network",
  "website-monitor",
  "developer-toolbox",
  "media-studio",
  "api-tools",
  "website-inspector",
  "website-crawler",
  "quick-share",
  "internet-toolbox"
]);

const LEGACY_COMPONENTS = new Set([
  "osint-sherlock",
  "osint-spiderfoot",
  "osint-epieos",
  "osint-theharvester",
  "osint-amass",
  "qr-studio",
  "domain-dns",
  "ssl-checker",
  "ip-lookup",
  "ping-tcp",
  "http-status",
  "http-headers",
  "uptime-monitor",
  "port-checker",
  "redirect-tester",
  "url-codec",
  "json-tools",
  "base64-tools",
  "hash-generator",
  "uuid-generator",
  "password-generator",
  "jwt-decoder",
  "timestamp-converter",
  "cron-expression",
  "regex-tester",
  "code-formatter",
  "markdown-editor",
  "text-tools",
  "image-tools",
  "favicon-generator",
  "webhook-tester",
  "request-builder",
  "email-tools",
  "meta-checker",
  "robots-sitemap",
  "technology-detector",
  "user-agent-parser",
  "subnet-calculator",
  "dns-ssl-monitor",
  "website-screenshot",
  "source-viewer",
  "share-clipboard",
  "temporary-file-share",
  "pastebin"
]);

const BUILDABLE = new Set([...PUBLIC_EXAMPLES, ...LEGACY_COMPONENTS, "process-probe"]);
const directory = id => path.join(__dirname, "../../examples/addons", id);

async function contents(base, prefix = "") {
  const files = new Map();
  for (const entry of await fs.readdir(base, { withFileTypes: true })) {
    if (entry.name === "bundle.json") continue;
    const name = prefix + entry.name;
    if (entry.isDirectory()) {
      for (const [child, data] of await contents(path.join(base, entry.name), name + "/")) files.set(child, data);
    } else if (entry.isFile()) files.set(name, await fs.readFile(path.join(base, entry.name)));
  }
  return files;
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function addBundle(files, id, prefix = "", promote = false) {
  const bundle = await readJson(path.join(directory(id), "bundle.json"), {});
  for (const [target, source] of Object.entries(bundle)) {
    const sourcePath = path.resolve(directory(id), source);
    if (!sourcePath.startsWith(path.resolve(__dirname, "../../examples/addons/_shared") + path.sep))
      throw new Error("Invalid shared addon source");
    const data = await fs.readFile(sourcePath);
    files.set(prefix + target, data);
    if (promote && (target.startsWith("assets/") || target.startsWith("views/")) && !files.has(target))
      files.set(target, data);
  }
}

async function addComponent(files, id) {
  if (!LEGACY_COMPONENTS.has(id)) throw new Error("Invalid composite utility member");
  const prefix = "components/" + id + "/";
  const componentFiles = await contents(directory(id));
  for (const [name, data] of componentFiles) {
    files.set(prefix + name, data);
    // Native view helpers are bound to the parent package root. Promote component
    // views so legacy public pages keep rendering without retaining a second addon.
    if ((name.startsWith("views/") || name.startsWith("assets/")) && !files.has(name)) files.set(name, data);
  }
  await addBundle(files, id, prefix, true);
}

async function manifest(id) {
  if (!BUILDABLE.has(id)) throw new Error("Unknown addon example");
  return JSON.parse(await fs.readFile(path.join(directory(id), "addon.json"), "utf8"));
}

async function packageFiles(id) {
  if (!BUILDABLE.has(id)) throw new Error("Unknown addon example");
  const files = await contents(directory(id));
  await addBundle(files, id);

  const composition = await readJson(path.join(directory(id), "compose.json"), null);
  if (composition) {
    if (!Array.isArray(composition.members) || !composition.members.length)
      throw new Error("Invalid composite utility");
    for (const member of composition.members) await addComponent(files, member.id);
  }

  return files;
}

function archive(files) {
  const zip = new ZipFile();
  for (const [name, content] of files) zip.addBuffer(content, name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  return result;
}

async function example(id = "personal-notes") {
  return archive(await packageFiles(id));
}

example.has = id => BUILDABLE.has(id);
example.publicHas = id => PUBLIC_EXAMPLES.has(id);
example.ids = () => [...PUBLIC_EXAMPLES];
example.packageFiles = packageFiles;
example.archive = archive;
example.manifest = manifest;
example.list = async ({ includeManifest = false } = {}) =>
  Promise.all(
    example.ids().map(async id => {
      const definition = await manifest(id);
      return {
        id,
        ...(includeManifest ? { manifest: definition } : {}),
        name: definition.name,
        version: definition.version,
        description: definition.description,
        filename: id + "-" + definition.version + ".zip"
      };
    })
  );
example.filename = async id => {
  const definition = await manifest(id);
  return id + "-" + definition.version + ".zip";
};
example.directory = directory;
example.legacy = require("../../examples/addons/legacy.json");
example.legacyComponents = LEGACY_COMPONENTS;

module.exports = example;
