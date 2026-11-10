"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const entry = path.resolve(__dirname, "../../standalone-installer/install.sh");

function fixture(t, { osId = "ubuntu", osVersion = "24.04", arch = "x86_64" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-installer-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (rel, content = "", executable = false) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    if (executable) fs.chmodSync(file, 0o755);
    return file;
  };
  write("etc/os-release", `ID=${osId}\nVERSION_ID="${osVersion}"\n`);
  write("proc/meminfo", "MemAvailable: 4194304 kB\n");
  write("tmp/quangit-installer-fixture/disk-kb", "16777216\n");
  write("tmp/quangit-installer-fixture/arch", arch);
  write("tmp/quangit-installer-fixture/sockets", "");
  function run(args = ["--dry-run", "--non-interactive", "--domain", "app.example.com"]) {
    return spawnSync("bash", [entry, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        QUANGIT_INSTALLER_TESTING: "1",
        QUANGIT_INSTALLER_TEST_ROOT: root
      }
    });
  }
  return { root, write, run };
}

test("clean Ubuntu reports isolated Docker plan without any filesystem change", t => {
  const { root, run } = fixture(t);
  const before = fs.readdirSync(root).sort();
  const result = run(["--dry-run", "--non-interactive", "--json", "--domain", "app.example.com"]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "pass");
  assert.equal(report.host.aaPanel, false);
  assert.equal(report.host.appPort, "39080");
  assert.equal(report.changesApplied, false);
  assert.match(report.proposedActions.join("\n"), /quangit-standalone/);
  assert.deepEqual(fs.readdirSync(root).sort(), before);
});

test("aaPanel Nginx is reused; no conflicting webserver installation planned", t => {
  const { write, run } = fixture(t);
  write("www/server/panel/data/port.pl", "8888\n");
  write("www/server/nginx/sbin/nginx", "#!/bin/sh\nexit 0\n", true);
  write(
    "tmp/quangit-installer-fixture/sockets",
    'LISTEN 0 512 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=55,fd=8))\n' +
      'LISTEN 0 512 0.0.0.0:443 0.0.0.0:* users:(("nginx",pid=55,fd=9))\n'
  );
  const result = run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /aaPanel: true \| Nginx: aapanel/);
  assert.match(result.stdout, /Reuse existing aaPanel Nginx/);
});

test("existing configured domain blocks a second website", t => {
  const { write, run } = fixture(t);
  write("etc/nginx/sites-available/app.conf", "server_name app.example.com;\n");
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /Domain already occurs/);
});

test("existing primary deployment blocks ownership takeover", t => {
  const { write, run } = fixture(t);
  write("www/wwwroot/quangit.pro/server.js", "// existing\n");
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /Existing Application installation/);
});

test("aaPanel without its Nginx binary fails closed", t => {
  const { write, run } = fixture(t);
  write("www/server/panel/data/port.pl", "8888\n");
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /aaPanel found without its Nginx binary/);
});

test("Apache on ports 80 and 443 blocks automatic Nginx integration", t => {
  const { write, run } = fixture(t);
  write("usr/sbin/nginx", "#!/bin/sh\n", true);
  write("tmp/quangit-installer-fixture/sockets", 'LISTEN 0 512 0.0.0.0:443 0.0.0.0:* users:(("apache2",pid=2))\n');
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /owned by Apache/);
});

test("unattributed bound HTTPS port is blocked, not presumed to be Nginx", t => {
  const { write, run } = fixture(t);
  write("usr/sbin/nginx", "#!/bin/sh\n", true);
  write("tmp/quangit-installer-fixture/sockets", "LISTEN 0 512 0.0.0.0:443 0.0.0.0:*\n");
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /ownership is not verified/);
});

test("occupied loopback port selects a different proposed port", t => {
  const { write, run } = fixture(t);
  write("tmp/quangit-installer-fixture/sockets", "LISTEN 0 512 127.0.0.1:39080 0.0.0.0:*\n");
  const result = run(["--dry-run", "--json", "--domain", "app.example.com"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).host.appPort, "39081");
});

test("unsupported OS is blocked", t => {
  const { run } = fixture(t, { osId: "debian", osVersion: "11" });
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /Unsupported OS/);
});

test("native mode, execution request, bad domains and no dry-run are rejected", t => {
  const { run } = fixture(t);
  const cases = [
    ["--dry-run", "--mode", "native", "--domain", "app.example.com"],
    ["--execute", "--domain", "app.example.com"],
    ["--dry-run", "--domain", "-bad.example.com"],
    ["--dry-run", "--domain", "app.example.com;echo hacked"],
    ["--non-interactive", "--domain", "app.example.com"]
  ];
  for (const args of cases) {
    const result = run(args);
    assert.equal(result.status, 2, `${args.join(" ")} returned ${result.status}`);
  }
});

test("JSON report remains machine-readable if host release metadata contains quotes", t => {
  const { write, run } = fixture(t);
  write("etc/os-release", 'ID=ubuntu\nVERSION_ID="24.04\\\"evil"\n');
  const result = run(["--dry-run", "--json", "--domain", "app.example.com"]);
  assert.equal(result.status, 3);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "blocked");
  assert.equal(report.changesApplied, false);
});

test("socket inventory missing blocks the plan", t => {
  const { root, run } = fixture(t);
  fs.rmSync(path.join(root, "tmp/quangit-installer-fixture/sockets"));
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /Cannot inventory listening TCP ports/);
});

test("an existing standalone Compose project blocks ownership takeover", t => {
  const { write, run } = fixture(t);
  write("tmp/quangit-installer-fixture/existing-docker", "present\n");
  const result = run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /Existing Application installation/);
});

test("existing system Nginx is integrated rather than replaced", t => {
  const { write, run } = fixture(t);
  write("usr/sbin/nginx", "#!/bin/sh\n", true);
  write("tmp/quangit-installer-fixture/sockets", 'LISTEN 0 512 *:80 *:* users:(("nginx",pid=1))\n');
  const result = run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Integrate with existing Nginx/);
});

test("existing Fleet/Load Balance agent blocks standalone even when its container is exited", t => {
  const { write, run } = fixture(t);
  write("tmp/quangit-installer-fixture/existing-fleet", "exited managed agent\n");
  const result = run(["--dry-run", "--json", "--domain", "lab.example.com"]);
  assert.equal(result.status, 3);
  const report = JSON.parse(result.stdout);
  assert.equal(report.fleetResourcesDetected, true);
  assert.equal(report.existingInstallation, false);
  assert.match(report.blockers.join(" "), /Fleet\/Load Balance/);
  assert.equal(report.changesApplied, false);
});

test("existing Fleet systemd unit blocks standalone regardless of Docker inventory", t => {
  const { write, run } = fixture(t);
  write("etc/systemd/system/quangit-fleet-link-example.service", "[Unit]\nDescription=Old fleet agent\n");
  const result = run(["--dry-run", "--json", "--domain", "lab.example.com"]);
  assert.equal(result.status, 3);
  assert.equal(JSON.parse(result.stdout).fleetResourcesDetected, true);
});
