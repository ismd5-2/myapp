"use strict";
// Local loopback relay. No dependencies, persistent credentials, browser storage or log of the callback.
const http = require("node:http");
function callback(address, site) {
  const request = new URL(address, "http://127.0.0.1:1455");
  if (request.origin !== "http://127.0.0.1:1455" || request.pathname !== "/auth/callback" || address.length > 4500)
    return;
  const params = request.searchParams;
  if (!/^[\w-]{43}$/.test(params.get("state") || "")) return;
  const response = new URLSearchParams();
  for (const name of ["state", "error", "code", "client_id"]) {
    if (params.getAll(name).length > 1) return;
    if (params.has(name)) response.set(name, params.get(name));
  }
  if (!response.get("code") && !response.get("error")) return;
  return site + "/admin?tab=core&coreTab=mcp#chatgpt=" + response;
}
function listen(site) {
  if (new URL(site).origin !== site || !site.startsWith("https://"))
    throw Error("Expected the HTTPS origin of your own server.");
  const server = http.createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const dest = req.method === "GET" && req.headers.host === "127.0.0.1:1455" && callback(req.url, site);
    if (!dest) return res.writeHead(404).end();
    res.writeHead(303, { Location: dest }).end();
    server.close();
  });
  server.on("error", () => {
    console.error("Loopback port 1455 unavailable.");
    process.exitCode = 1;
  });
  server.listen(1455, "127.0.0.1", () =>
    console.log("Ready. Choose Continue with ChatGPT in Admin on " + site + ". Callback expires in 5 minutes.")
  );
  setTimeout(() => server.close(), 300000).unref();
}
if (require.main === module) listen(process.argv[2] || "__SITE_ORIGIN__");
module.exports = { callback };
