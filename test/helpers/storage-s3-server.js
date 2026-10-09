const http = require("node:http");
const crypto = require("node:crypto");
const xml = value =>
  String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
async function start() {
  const objects = new Map();
  let failure = 0;
  let signed = 0;
  let afterPut = () => {};
  let beforeDelete = () => {};
  const server = http.createServer(async (req, res) => {
    if (!req.headers.authorization?.startsWith("AWS4-HMAC-SHA256")) {
      res.writeHead(403);
      return res.end();
    }
    signed++;
    if (failure) {
      res.writeHead(failure, { "content-type": "application/xml" });
      return res.end("<Error><Code>AccessDenied</Code><Message>provider-secret-fixture</Message></Error>");
    }
    const u = new URL(req.url, "http://fixture");
    const parts = decodeURIComponent(u.pathname).split("/").filter(Boolean);
    parts.shift();
    const key = parts.join("/");
    if (req.method === "HEAD" && !key) {
      res.writeHead(200);
      return res.end();
    }
    if (req.method === "GET" && u.searchParams.has("list-type")) {
      const prefix = u.searchParams.get("prefix") || "",
        max = Math.min(2, Number(u.searchParams.get("max-keys") || 1000)),
        offset = Number(u.searchParams.get("continuation-token") || 0);
      const rows = [...objects].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)),
        items = rows.slice(offset, offset + max),
        truncated = offset + max < rows.length;
      res.writeHead(200, { "content-type": "application/xml" });
      return res.end(
        '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>media-test</Name><IsTruncated>' +
          truncated +
          "</IsTruncated>" +
          (truncated ? "<NextContinuationToken>" + (offset + max) + "</NextContinuationToken>" : "") +
          items
            .map(
              ([k, o]) =>
                "<Contents><Key>" +
                xml(k) +
                "</Key><LastModified>2026-10-05T00:00:00Z</LastModified><ETag>" +
                xml(o.etag) +
                "</ETag><Size>" +
                o.body.length +
                "</Size><StorageClass>STANDARD</StorageClass></Contents>"
            )
            .join("") +
          "</ListBucketResult>"
      );
    }
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] === "*" && objects.has(key)) {
        res.writeHead(412, { "content-type": "application/xml" });
        return res.end("<Error><Code>PreconditionFailed</Code></Error>");
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks),
        etag = '"' + crypto.createHash("md5").update(body).digest("hex") + '"';
      objects.set(key, { body, etag, sha: req.headers["x-amz-meta-sha256"] });
      res.writeHead(200, { etag });
      res.end();
      afterPut(key);
      return;
    }
    if (req.method === "DELETE") {
      beforeDelete(key, req.headers["if-match"]);
      if (req.headers["if-match"] && objects.get(key)?.etag !== req.headers["if-match"]) {
        res.writeHead(412, { "content-type": "application/xml" });
        return res.end("<Error><Code>PreconditionFailed</Code></Error>");
      }
      objects.delete(key);
      res.writeHead(204);
      return res.end();
    }
    const item = objects.get(key);
    if (!item) {
      res.writeHead(404, { "content-type": "application/xml" });
      return res.end("<Error><Code>NoSuchKey</Code></Error>");
    }
    if (req.headers["if-none-match"] === item.etag) {
      res.writeHead(304);
      return res.end();
    }
    let body = item.body,
      status = 200;
    const headers = {
      etag: item.etag,
      "last-modified": "Mon, 05 Oct 2026 00:00:00 GMT",
      "x-amz-meta-sha256": item.sha || ""
    };
    if (req.headers.range) {
      const [, a, b] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range) || [];
      let begin = a ? Number(a) : Math.max(0, body.length - Number(b)),
        end = a ? (b ? Number(b) : body.length - 1) : body.length - 1;
      if (begin > end || begin >= body.length) {
        res.writeHead(416);
        return res.end();
      }
      end = Math.min(end, body.length - 1);
      headers["content-range"] = "bytes " + begin + "-" + end + "/" + body.length;
      body = body.subarray(begin, end + 1);
      status = 206;
    }
    headers["content-length"] = body.length;
    res.writeHead(status, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    objects,
    setBeforeDelete: fn => {
      beforeDelete = fn;
    },
    setAfterPut: fn => {
      afterPut = fn;
    },
    endpoint: "http://127.0.0.1:" + server.address().port,
    setFailure: value => {
      failure = value;
    },
    get signed() {
      return signed;
    },
    close: () =>
      new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      })
  };
}
module.exports = { start };
