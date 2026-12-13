"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Keep an existing signed channel on its original storage. Aliases below
// only route the fixed public inventory and never expose another directory.
function distributionRoot(base = "/srv") {
  const roots = ["ismd5-standalone-public", "quangit-standalone-public"].map(name => path.join(base, name));
  const present = roots.filter(dir => fs.existsSync(dir));
  if (present.length > 1) throw Error("Ambiguous Standalone public directories");
  return present[0] || roots[0];
}
const ROOT = distributionRoot();
const FILES = new Set([
  "statement.json",
  "publisher.sig",
  "publisher-public.pem",
  "image-receipt.json",
  "release.zip",
  "attestation.jsonl",
  "app-manifest.json",
  "installer-attestation.jsonl"
]);
const UNAVAILABLE =
  JSON.stringify({
    schemaVersion: 1,
    status: "unavailable",
    reason: "Chưa có bản cài được ký và phê duyệt. Máy chủ của bạn chưa bị thay đổi."
  }) + "\n";

// This route has its own directory and inventory. Never expose Build Center
// uploads, account records, private signing material or arbitrary filenames.
function installerPublicResponse(req, res, pathname, root = ROOT) {
  pathname = pathname.replace(/^\/quangit-installer\//, "/ismd5-installer/");
  if (pathname !== "/install.sh" && !pathname.startsWith("/ismd5-installer/")) return false;
  const reply = (status, body) => {
    res.writeHead(status);
    res.end(req.method === "HEAD" ? "" : body);
    return true;
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  if (!["GET", "HEAD"].includes(req.method)) {
    res.setHeader("Allow", "GET, HEAD");
    return reply(405, "Method not allowed\n");
  }
  let relative;
  if (pathname === "/install.sh") relative = "bootstrap.sh";
  else if (pathname === "/ismd5-installer/client.py") relative = "online_install.py";
  else if (/^\/ismd5-installer\/tools\/cosign-\d{1,3}\.\d{1,3}\.\d{1,3}-linux-amd64$/.test(pathname))
    relative = pathname.slice("/ismd5-installer/".length);
  else if (pathname === "/ismd5-installer/latest.json") relative = "latest.json";
  else {
    const match = /^\/ismd5-installer\/releases\/([a-f0-9]{40})\/([a-zA-Z.-]+)$/.exec(pathname);
    if (!match || !FILES.has(match[2])) return reply(404, "Installer file not found\n");
    relative = path.join("releases", match[1], match[2]);
  }
  const json = relative.endsWith(".json");
  if (json) res.setHeader("Content-Type", "application/json; charset=utf-8");
  let fd;
  try {
    if (fs.realpathSync(root) !== root) return reply(404, "Installer file not found\n");
    let current = root;
    for (const part of relative.split(path.sep)) {
      current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink()) return reply(404, "Installer file not found\n");
    }
    fd = fs.openSync(current, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const info = fs.fstatSync(fd);
    const limit = relative.startsWith("tools/")
      ? 192 * 1024 * 1024
      : relative.endsWith(".zip")
        ? 12 * 1024 ** 3
        : 4 * 1024 * 1024;
    if (!info.isFile() || info.size < 1 || info.size > limit) {
      fs.closeSync(fd);
      return reply(404, "Installer file not found\n");
    }
    res.setHeader("Content-Length", info.size);
    if (relative.endsWith(".zip")) res.setHeader("Content-Type", "application/zip");
    if (relative.startsWith("tools/")) res.setHeader("Content-Type", "application/octet-stream");
    res.writeHead(200);
    if (req.method === "HEAD") {
      fs.closeSync(fd);
      res.end();
    } else {
      const stream = fs.createReadStream(current, { fd, autoClose: true });
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    }
    return true;
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    if (relative === "latest.json" && error.code === "ENOENT") return reply(200, UNAVAILABLE);
    return reply(404, "Installer file not found\n");
  }
}

module.exports = { installerPublicResponse, distributionRoot };
