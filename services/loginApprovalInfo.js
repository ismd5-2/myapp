"use strict";
const { open } = require("node:fs/promises");
const { isIP } = require("node:net");
const { pipeline } = require("node:stream/promises");
const { createGunzip } = require("node:zlib");
const ipaddr = require("ipaddr.js");
const { Reader } = require("mmdb-lib");
const network = require("./analyticsNetwork");

// Load only on an owner-authorized detail view. Stream into one bounded buffer
// instead of retaining both compressed and decompressed copies for each request.
async function loadDatabase() {
  const file = await open(require.resolve("dbip-city-lite/dbip-city-lite.mmdb.gz"), "r");
  try {
    const trailer = Buffer.alloc(4);
    const { size } = await file.stat();
    await file.read(trailer, 0, 4, size - 4);
    const length = trailer.readUInt32LE();
    if (!length || length > 160 * 1024 * 1024) throw Error("Invalid IP database size");
    const buffer = Buffer.alloc(length);
    let offset = 0;
    await pipeline(
      file.createReadStream({ start: 0, highWaterMark: 512 * 1024 }),
      createGunzip({ chunkSize: 512 * 1024 }),
      async chunks => {
        for await (const chunk of chunks) {
          buffer.set(chunk, offset);
          offset += chunk.length;
        }
      },
      { signal: AbortSignal.timeout(5000) }
    );
    if (offset !== length) throw Error("Incomplete IP database");
    return new Reader(buffer);
  } finally {
    await file.close();
  }
}
let database;
function sharedDatabase() {
  if (!database) {
    database = loadDatabase().finally(() => {
      // Coalesce concurrent lookups and avoid keeping a database per idle worker.
      setTimeout(() => (database = undefined), 120000).unref();
    });
  }
  return database;
}
async function location(ip, lang = "vi") {
  if (!isIP(ip)) return "";
  try {
    const address = ipaddr.process(ip);
    const normalized = address.toString();
    if (address.range() !== "unicast" || network.describe(normalized).kind === "edge") return "";
    const record = (await sharedDatabase()).get(normalized);
    const code = record?.country?.iso_code;
    if (!/^[A-Z]{2}$/.test(code || "") || code === "ZZ") return "";
    const country = new Intl.DisplayNames([lang], { type: "region" }).of(code);
    const name = field => field?.names?.[lang] || field?.names?.en;
    return [...new Set([name(record.city), name(record.subdivisions?.[0]), country].filter(Boolean))].join(", ");
  } catch {
    // A missing database or unsupported address must never block a decision.
    return "";
  }
}

function device(ua = "") {
  const systems = [
    [/Android/i, "Android"],
    [/iPhone|iPad/i, "iOS"],
    [/Windows/i, "Windows"],
    [/Macintosh/i, "macOS"],
    [/CrOS/i, "ChromeOS"],
    [/Linux/i, "Linux"]
  ];
  const browsers = [
    [/NativeAndroid/i, "Android"],
    [/SamsungBrowser/i, "Samsung Internet"],
    [/Edg(?:A|iOS)?\//i, "Edge"],
    [/OPR\//i, "Opera"],
    [/Firefox|FxiOS/i, "Firefox"],
    [/Chrome|CriOS/i, "Chrome"],
    [/Safari/i, "Safari"]
  ];
  const browser = browsers.find(([pattern]) => pattern.test(ua))?.[1];
  const os = systems.find(([pattern]) => pattern.test(ua))?.[1];
  return [...new Set([browser, os].filter(Boolean))].join(" · ");
}

module.exports = { location, device };
