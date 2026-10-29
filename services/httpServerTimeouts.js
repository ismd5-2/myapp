"use strict";
/** File Manager streams have no total body deadline. Other request bodies keep a finite deadline. */
module.exports = (server, { bodyMs = 300000, idleMs = 120000 } = {}) => {
  server.requestTimeout = 0;
  server.headersTimeout = 60000;
  server.setTimeout(idleMs);
  server.prependListener("request", (req, res) => {
    if (!req.headers["content-length"] && !req.headers["transfer-encoding"]) return;
    const stream =
      req.method === "POST" &&
      req.url.split("?")[0] === "/api/addons/file-manager/files/upload" &&
      /^application\/octet-stream(?:;|$)/i.test(req.headers["content-type"] || "");
    // The normal authenticated addon route still rejects unauthorized uploads and enforces account quotas.
    if (stream) return;
    const cleanup = () => {
      clearTimeout(timer);
      req.off("end", cleanup);
      req.off("aborted", cleanup);
      res.off("close", cleanup);
    };
    const timer = setTimeout(() => {
      if (!res.headersSent) res.statusCode = 408;
      res.once("finish", () => req.destroy());
      res.end();
      cleanup();
    }, bodyMs);
    timer.unref?.();
    req.once("end", cleanup);
    req.once("aborted", cleanup);
    res.once("close", cleanup);
  });
};
