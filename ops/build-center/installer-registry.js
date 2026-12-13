"use strict";
const fs = require("node:fs");
const path = require("node:path");
const ROOT = require("./installer-public").distributionRoot();
const HEX = /^[a-f0-9]{64}$/;
const TYPES = new Set([
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.docker.distribution.manifest.v2+json"
]);

// Read-only mirror of immutable Standalone images. No catalog, tags, pushes or arbitrary paths.
// The publication operator validates every blob against the sealed OCI digest.
function installerRegistryResponse(req, res, pathname, root = ROOT) {
  pathname = pathname.replace(/^\/v2\/quangit-standalone\//, "/v2/ismd5-standalone/");
  if (pathname !== "/v2/" && !pathname.startsWith("/v2/ismd5-standalone/")) return false;
  res.setHeader("Docker-Distribution-API-Version", "registry/2.0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  const reply = (status, code) => {
    res.setHeader("Content-Type", "application/json");
    res.writeHead(status);
    res.end(
      req.method === "HEAD"
        ? ""
        : JSON.stringify(code ? { errors: [{ code, message: "Installer registry request rejected" }] } : {})
    );
    return true;
  };
  if (!["GET", "HEAD"].includes(req.method)) {
    res.setHeader("Allow", "GET, HEAD");
    return reply(405, "UNSUPPORTED");
  }
  if (pathname === "/v2/") return reply(200);
  const match = /^\/v2\/ismd5-standalone\/(manifests|blobs)\/sha256:([a-f0-9]{64})$/.exec(pathname);
  if (!match) return reply(404, "MANIFEST_UNKNOWN");
  let fd;
  try {
    if (fs.realpathSync(root) !== root) return reply(404, "MANIFEST_UNKNOWN");
    const inventory = path.join(root, "registry.json");
    if (fs.lstatSync(inventory).isSymbolicLink() || fs.statSync(inventory).size > 1024 * 1024)
      return reply(404, "MANIFEST_UNKNOWN");
    const graph = JSON.parse(fs.readFileSync(inventory, "utf8"));
    const digest = "sha256:" + match[2];
    const entry = graph.blobs?.[digest];
    const layout = entry?.layout ?? "oci";
    const mediaType = match[1] === "manifests" ? graph.manifests?.[digest] : "application/octet-stream";
    if (
      graph.schemaVersion !== 1 ||
      !entry ||
      !["oci", "oci-mongodb", "oci-redis"].includes(layout) ||
      !/^[a-f0-9]{40}$/.test(entry.commit) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 1 ||
      entry.size > 12 * 1024 ** 3 ||
      (match[1] === "manifests" && !TYPES.has(mediaType)) ||
      !HEX.test(match[2])
    )
      return reply(404, "MANIFEST_UNKNOWN");
    let file = root;
    for (const part of ["releases", entry.commit, layout, "blobs", "sha256", match[2]]) {
      file = path.join(file, part);
      if (fs.lstatSync(file).isSymbolicLink()) return reply(404, "MANIFEST_UNKNOWN");
    }
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.size !== entry.size) {
      fs.closeSync(fd);
      fd = undefined;
      return reply(404, "BLOB_UNKNOWN");
    }
    res.setHeader("Content-Type", mediaType);
    res.setHeader("Content-Length", info.size);
    res.setHeader("Docker-Content-Digest", digest);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.writeHead(200);
    if (req.method === "HEAD") {
      fs.closeSync(fd);
      fd = undefined;
      res.end();
    } else {
      const stream = fs.createReadStream(file, { fd, autoClose: true });
      fd = undefined;
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    }
    return true;
  } catch {
    if (fd !== undefined) fs.closeSync(fd);
    return reply(404, "BLOB_UNKNOWN");
  }
}
module.exports = { installerRegistryResponse };
