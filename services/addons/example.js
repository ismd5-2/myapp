/** Build installable examples from checked-in source; no generated binary is required in Git. */
const fs = require("node:fs/promises");
const path = require("node:path");
const { ZipFile } = require("yazl");

const EXAMPLES = new Set([
  "personal-notes",
  "url-shortener",
  "qr-studio",
  "file-manager",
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
  "jwt-decoder"
]);

const directory = id => path.join(__dirname, "../../examples/addons", id);

async function manifest(id) {
  if (!EXAMPLES.has(id)) throw new Error("Unknown addon example");
  return JSON.parse(await fs.readFile(path.join(directory(id), "addon.json"), "utf8"));
}

async function example(id = "personal-notes") {
  if (!EXAMPLES.has(id)) throw new Error("Unknown addon example");
  const zip = new ZipFile();
  for (const name of ["addon.json", "server.js", "ui.js"])
    zip.addBuffer(await fs.readFile(path.join(directory(id), name)), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  return result;
}

example.has = id => EXAMPLES.has(id);
example.manifest = manifest;
example.list = async () =>
  Promise.all(
    [...EXAMPLES].map(async id => {
      const definition = await manifest(id);
      return {
        id,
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

module.exports = example;
