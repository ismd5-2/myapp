const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { spawn, spawnSync } = require("node:child_process");
const { mkdtemp, readFile, writeFile, rename, rm } = require("node:fs/promises");
const http = require("node:http");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const binary = process.env.URL_BLOCKLIST_TEST_NGINX;
const host = "blocklist.example.test";
const hit = (port, path, method = "GET", headers = {}) =>
  new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path, method, headers: { host, ...headers } }, res => {
      res.resume();
      res.once("end", () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    request.once("error", reject).end();
  });

test(
  "real loopback Nginx suppresses owned blocks and preserves unrelated 403 logging",
  {
    skip: !binary && "requires URL_BLOCKLIST_TEST_NGINX",
    timeout: 15000
  },
  async t => {
    const dir = await mkdtemp(join(tmpdir(), "url-blocklist-nginx-"));
    const access = join(dir, "access.log");
    const reserved = http.createServer().listen(0, "127.0.0.1");
    await once(reserved, "listening");
    const port = reserved.address().port;
    await new Promise(resolve => reserved.close(resolve));

    process.env.URL_BLOCKLIST_TRUSTED_PROXY_CIDRS = "127.0.0.1/32";
    const express = require("express");
    const app = express();
    const matcher = require("../../services/urlBlocklistMatcher");
    const { managedNginx } = require("../../services/urlBlocklistEdge");
    const rule = { host, path: "/system-block", method: "GET", enabled: true, layers: ["system"] };
    matcher.install(matcher.compile([rule]));
    app.use(require("../../middleware/urlBlocklist"));
    app.get("/control-403", (req, res) => {
      assert.equal(req.get("X-Origin-URL-Blocklist"), undefined);
      res.sendStatus(403);
    });
    app.use((_req, res) => res.sendStatus(200));
    const upstream = app.listen(0, "127.0.0.1");
    let proxy;
    t.after(async () => {
      if (proxy && proxy.exitCode === null && proxy.signalCode === null) {
        proxy.kill("SIGQUIT");
        await once(proxy, "exit");
      }
      await new Promise(resolve => upstream.close(resolve));
      await rm(dir, { recursive: true, force: true });
    });
    await once(upstream, "listening");

    const expiresAt = new Date(Date.now() + 500);
    const timed = { ...rule, id: "timed", path: "/timed-edge", layers: ["nginx"], expiresAt };
    const retained = { ...rule, id: "retained", path: "/edge-block", layers: ["nginx"] };
    const candidate = managedNginx(host, [retained, timed], 2);
    const include = join(dir, "blocklist.conf");
    await writeFile(include, candidate.http);
    const nginxConfig = join(dir, "nginx.conf");
    await writeFile(
      nginxConfig,
      `
    daemon off;
    pid ${dir}/nginx.pid;
    error_log stderr;
    events {}
    http {
      client_body_temp_path ${dir}/client;
      proxy_temp_path ${dir}/proxy;
      fastcgi_temp_path ${dir}/fastcgi;
      uwsgi_temp_path ${dir}/uwsgi;
      scgi_temp_path ${dir}/scgi;
      log_format proof '$request_method $request_uri $status';
      include ${include};
      server {
        listen 127.0.0.1:${port};
        server_name ${host};
        ${candidate.server}
        ${candidate.probes.join("\n")}
        access_log ${access} proof ${candidate.accessLogCondition};
        location / {
          proxy_pass http://127.0.0.1:${upstream.address().port};
          proxy_set_header Host $host;
          ${candidate.publicRequest}
          ${candidate.publicProxy}
        }
      }
    }
  `
    );
    const args = ["-p", dir, "-c", nginxConfig, "-e", "stderr"];
    const preflight = spawnSync(binary, [...args, "-t"], { encoding: "utf8" });
    assert.equal(preflight.status, 0, preflight.stderr || preflight.error?.message);
    proxy = spawn(binary, args, { stdio: "ignore" });
    const deadline = Date.now() + 4000;
    while (!(await hit(port, "/ready").catch(() => false))) {
      assert.ok(Date.now() < deadline, "isolated Nginx startup");
      await delay(25);
    }
    assert.equal((await hit(port, "/edge-block?sample")).status, 403);
    assert.equal((await hit(port, "/timed-edge")).status, 403);
    assert.equal((await hit(port, "/edge-block", "POST")).status, 200);
    assert.equal((await hit(port, "/edge-block/")).status, 200);
    const origin = await hit(port, "/system-block");
    assert.equal(origin.status, 403);
    assert.equal(origin.headers["x-origin-url-blocklist"], undefined);
    assert.equal((await hit(port, "/control-403", "GET", { "X-Origin-URL-Blocklist": "1" })).status, 403);
    const log = await readFile(access, "utf8");
    assert.doesNotMatch(log, /GET \/edge-block\?sample|\/system-block/);
    assert.match(log, /GET \/control-403 403/);
    assert.match(log, /POST \/edge-block 200/);
    const expiry = require("../../services/urlBlocklistExpiry");
    const expired = expiry.apply([retained, timed], expiresAt.getTime());
    assert.deepEqual(expired.expired, ["timed"]);
    const replacement = managedNginx(
      host,
      expired.rules.filter(item => item.enabled),
      3
    );
    await writeFile(include + ".new", replacement.http);
    await rename(include + ".new", include);
    const next = spawnSync(binary, [...args, "-t"], { encoding: "utf8" });
    assert.equal(next.status, 0, next.stderr || next.error?.message);
    assert.equal(proxy.kill("SIGHUP"), true);
    const reloadDeadline = Date.now() + 4000;
    while ((await hit(port, "/timed-edge").catch(() => null))?.status !== 200) {
      assert.ok(Date.now() < reloadDeadline, "isolated Nginx reloaded the owned include");
      await delay(25);
    }
    assert.equal((await hit(port, "/edge-block")).status, 403);
    assert.equal((await hit(port, "/system-block")).status, 403);
  }
);
