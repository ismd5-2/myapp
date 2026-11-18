/* Reproducible offline zxcvbn dictionary chunks; no runtime fetch or CDN. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import * as common from "@zxcvbn-ts/language-common";
import * as en from "@zxcvbn-ts/language-en";

const output = path.resolve("..", "..", "examples", "addons", "developer-toolbox", "assets");
const data = JSON.stringify({
  translations: en.translations,
  graphs: common.adjacencyGraphs,
  dictionary: { ...common.dictionary, ...en.dictionary }
});
const packed = zlib.gzipSync(Buffer.from(data, "utf8"), { level: 9, mtime: 0 }).toString("base64");
const split = Math.ceil(packed.length / 2);
for (const [index, suffix, chunk] of [
  [0, "a", packed.slice(0, split)],
  [1, "b", packed.slice(split)]
]) {
  const asset = path.join(output, "p2-strength-data-" + suffix + ".js");
  fs.writeFileSync(
    asset,
    "/* Generated offline zxcvbn dictionary chunk " +
      (index + 1) +
      "/2. */\n" +
      "globalThis.DeveloperToolboxP2StrengthDictionary ??= [];\n" +
      "globalThis.DeveloperToolboxP2StrengthDictionary[" +
      index +
      "] = " +
      JSON.stringify(chunk) +
      ";\n"
  );
}
console.log(
  "Password dictionaries: gzip bytes=" +
    ((packed.length * 3) / 4).toFixed(0) +
    ", chunks=" +
    split +
    "+" +
    (packed.length - split)
);
