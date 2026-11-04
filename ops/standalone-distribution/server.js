"use strict";
const http = require("node:http");
const { installerPublicResponse } = require("../build-center/installer-public");
const { installerRegistryResponse } = require("../build-center/installer-registry");

function createServer(root = "/srv/quangit-standalone-public") {
  return http.createServer({ maxHeaderSize: 8192 }, (req, res) => {
    let pathname;
    try {
      pathname = new URL(req.url, "http://127.0.0.1").pathname;
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (installerPublicResponse(req, res, pathname, root)) return;
    if (installerRegistryResponse(req, res, pathname, root)) return;
    res.setHeader("Cache-Control", "no-store");
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(req.method === "HEAD" ? "" : "Not found\n");
  });
}

if (require.main === module) {
  const server = createServer();
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  server.listen(8788, process.env.HOST === "0.0.0.0" ? "0.0.0.0" : "127.0.0.1");
}

module.exports = { createServer };
