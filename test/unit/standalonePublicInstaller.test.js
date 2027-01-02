"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { installerPublicResponse } = require("../../ops/build-center/installer-public");

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qit-public-installer-"));
  const server = http.createServer((req, res) => {
    if (installerPublicResponse(req, res, new URL(req.url, "http://localhost").pathname, root)) return;
    res.writeHead(401);
    res.end("Login required");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const request = async (route, options) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, options);
    return { status: response.status, headers: response.headers, body: await response.text() };
  };
  return { root, request };
}

test("installer script and client are public; account, catalogs, uploads remain private", async t => {
  const { root, request } = await fixture(t);
  fs.writeFileSync(path.join(root, "bootstrap.sh"), "#!/bin/bash\necho installer\n");
  fs.writeFileSync(path.join(root, "online_install.py"), "print('client')\n");
  const script = await request("/install.sh");
  assert.equal(script.status, 200);
  assert.match(script.body, /^#!\/bin\/bash/);
  assert.equal(script.headers.get("x-content-type-options"), "nosniff");
  assert.equal(script.headers.get("cache-control"), "no-store");
  assert.equal((await request("/install.sh", { method: "HEAD" })).body, "");
  assert.equal((await request("/ismd5-installer/client.py")).status, 200);
  for (const route of ["/", "/builds.json", "/downloads/private.zip", "/api/files/upload", "/password"]) {
    assert.equal((await request(route)).status, 401, route);
  }
  const serverSource = fs.readFileSync(path.join(__dirname, "../../ops/build-center/server.js"), "utf8");
  assert.ok(
    serverSource.indexOf("if (installerPublicResponse(req, res, p))") <
      serverSource.lastIndexOf("const s = session(req)")
  );
});

test("unpublished channel reports unavailable; no fake installable release", async t => {
  const { request } = await fixture(t);
  const response = await request("/ismd5-installer/latest.json");
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).status, "unavailable");
  assert.equal((await request("/install.sh", { method: "POST" })).status, 405);
  assert.equal((await request("/ismd5-installer/latest.json", { method: "HEAD" })).body, "");
});

test("public file inventory rejects private names, traversal, directories and symlinks", async t => {
  const { root, request } = await fixture(t);
  const sha = "a".repeat(40);
  const release = path.join(root, "releases", sha);
  fs.mkdirSync(release, { recursive: true });
  fs.writeFileSync(path.join(release, "statement.json"), '{"commit":"test"}');
  fs.writeFileSync(path.join(release, "private.pem"), "never public");
  const prefix = `/ismd5-installer/releases/${sha}/`;
  assert.equal((await request(prefix + "statement.json")).status, 200);
  for (const name of ["private.pem", "auth.json", "..%2Fprivate.pem", "", "release.zip/extra"]) {
    assert.equal((await request(prefix + name)).status, 404, name);
  }
  fs.symlinkSync(path.join(release, "private.pem"), path.join(release, "publisher-public.pem"));
  assert.equal((await request(prefix + "publisher-public.pem")).status, 404);
  fs.renameSync(release, release + "-real");
  fs.symlinkSync(release + "-real", release);
  assert.equal((await request(prefix + "statement.json")).status, 404);
});

test("bootstrap pins its actual client, rejects changed download before execution and supports wget", t => {
  const root = path.resolve(__dirname, "../..");
  const script = fs.readFileSync(path.join(root, "standalone-installer/bootstrap.sh"), "utf8");
  const client = fs.readFileSync(path.join(root, "standalone-installer/online_install.py"));
  assert.ok(script.includes(crypto.createHash("sha256").update(client).digest("hex")));
  assert.ok(!script.includes("--insecure") && !script.includes("--no-check-certificate"));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qit-bootstrap-shell-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const command of ["bash", "python3", "openssl", "mktemp", "rm"]) {
    const located = spawnSync("which", [command], { encoding: "utf8" }).stdout.trim();
    fs.symlinkSync(located, path.join(tmp, command));
  }
  for (const downloader of ["curl", "wget"]) {
    const fake = path.join(tmp, downloader);
    fs.writeFileSync(
      fake,
      '#!/bin/bash\nprintf \'%s\' "$*" > "$ISMD5_TEST_CAPTURE"\nwhile (($#)); do\ncase $1 in\n--output) target=$2; shift 2;;\n--output-document=*) target=${1#*=}; shift;;\n*) shift;;\nesac\ndone\nprintf \'%s\' \'raise Exception("SHOULD_NOT_EXECUTE")\' > "$target"\n',
      { mode: 0o700 }
    );
    const result = spawnSync("bash", ["standalone-installer/bootstrap.sh", "--check"], {
      cwd: root,
      env: {
        ...process.env,
        PATH: tmp,
        GITHUB_REPOSITORY: "sample-team/widget",
        ISMD5_TEST_CAPTURE: path.join(tmp, "capture")
      },
      encoding: "utf8",
      timeout: 15000
    });
    assert.equal(result.status, 3, result.stderr);
    assert.match(result.stderr, /checksum mismatch/);
    assert.doesNotMatch(result.stderr, /Traceback|SHOULD_NOT_EXECUTE/);
    const url = "https://raw.githubusercontent.com/sample-team/widget/gh-pages/ismd5-installer/client.py";
    assert.ok(fs.readFileSync(path.join(tmp, "capture"), "utf8").includes(url));
    const automatic = spawnSync(
      "bash",
      ["standalone-installer/bootstrap.sh", "--distribution-host", "auto", "--check"],
      {
        cwd: root,
        env: {
          ...process.env,
          PATH: tmp,
          GITHUB_REPOSITORY: "sample-team/widget",
          ISMD5_TEST_CAPTURE: path.join(tmp, "capture")
        },
        encoding: "utf8",
        timeout: 15000
      }
    );
    assert.equal(automatic.status, 3, automatic.stderr);
    assert.match(automatic.stderr, /checksum mismatch/);
    assert.ok(fs.readFileSync(path.join(tmp, "capture"), "utf8").includes(url));
    fs.unlinkSync(path.join(tmp, "capture"));
    const blocked = spawnSync(
      "bash",
      ["standalone-installer/bootstrap.sh", "--distribution-host", "evil.example", "--check"],
      {
        cwd: root,
        env: {
          ...process.env,
          PATH: tmp,
          GITHUB_REPOSITORY: "sample-team/widget",
          ISMD5_TEST_CAPTURE: path.join(tmp, "capture")
        },
        encoding: "utf8",
        timeout: 15000
      }
    );
    assert.equal(blocked.status, 3);
    assert.match(blocked.stderr, /Unapproved distribution hostname/);
    assert.equal(fs.existsSync(path.join(tmp, "capture")), false);
    fs.unlinkSync(fake);
  }
});

test("online installer signature, archive and no-mutation regression suite", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_online_install.py"],
    {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
      timeout: 90000,
      env: { ...process.env, GITHUB_REPOSITORY: "example-dev/widget" }
    }
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /OK/);
});

test("lab apply requires real exact-SHA HTTP readiness including migrations, without redirects", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_apply_readiness.py"],
    {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
      timeout: 20000
    }
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Ran 7 tests/);
  assert.match(result.stderr, /OK/);
});
