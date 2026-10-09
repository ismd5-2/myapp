const http = require("node:http");
const fs = require("node:fs");
for (const [id, port] of [
  ["a", 13701],
  ["b", 13702]
]) {
  http
    .createServer((req, res) => {
      if (req.url === "/api/system/ready") {
        const ready = !fs.existsSync(process.env.LB_TEST_STATE + "/down-" + id);
        res.writeHead(ready ? 200 : 503, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            ready,
            release: { identity: "known", releaseSha: id.repeat(40), coreVersion: "1.49.0" },
            checks: { addons: "ready", node: "serving" }
          })
        );
      }
      res.end(id);
    })
    .listen(port, "127.0.0.1");
}
