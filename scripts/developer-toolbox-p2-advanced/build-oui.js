/* Build-time OUI prefix dataset from oui-data. No network access required by browser. */
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const source = path.join(__dirname, "node_modules", "oui-data", "index.json");
const target = path.join(
  process.env.TOOLBOX_SOURCE_ROOT || path.resolve(__dirname, "../../examples/addons/developer-toolbox"),
  "assets",
  "p2-oui-data.js"
);
const data = JSON.parse(fs.readFileSync(source, "utf8"));
const vendors = Object.create(null);
for (const [prefix, details] of Object.entries(data)) {
  if (!/^[A-Fa-f0-9]{6,9}$/.test(prefix)) throw Error("Invalid source prefix.");
  vendors[prefix.toUpperCase()] = String(details).split("\n")[0].trim().slice(0, 140);
}
const json = JSON.stringify(vendors);
const compressed = zlib.gzipSync(Buffer.from(json, "utf8"), { level: 9, mtime: 0 });
const base64 = compressed.toString("base64");
const lines = base64.match(/.{1,1024}/g) || [];
const result =
  "/* OUI source: oui-data@2.1.61, BSD-2-Clause; local offline vendor prefixes. */\n" +
  "globalThis.DeveloperToolboxP2OUIBase64 = \n" +
  lines.map(x => '  "' + x + '"').join(" +\n") +
  ";\n";
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, result);
console.log(
  "OUI records:",
  Object.keys(vendors).length,
  "JS bytes:",
  Buffer.byteLength(result),
  "compressed bytes:",
  compressed.length
);
