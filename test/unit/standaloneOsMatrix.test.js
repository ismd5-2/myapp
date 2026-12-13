"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const entry = process.env.ISMD5_OS_TEST_ENTRY || path.resolve(__dirname, "../../standalone-installer/install.sh");
const provision =
  process.env.ISMD5_OS_DEPENDENCIES_ENTRY || path.resolve(__dirname, "../../standalone-installer/os_dependencies.py");

function fixture(t, id, version, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ismd5-os-profile-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(name, value) {
    const dest = path.join(root, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, value);
    return dest;
  }
  write("etc/os-release", `ID=${id}\nVERSION_ID="${version}"\nID_LIKE="debian ubuntu rhel"\n`);
  write("proc/meminfo", "MemAvailable: 4194304 kB\n");
  write("tmp/ismd5-installer-fixture/disk-kb", "16777216\n");
  write("tmp/ismd5-installer-fixture/arch", options.arch || "x86_64");
  write("tmp/ismd5-installer-fixture/sockets", "");
  if (options.selinux) write("tmp/ismd5-installer-fixture/selinux", options.selinux);
  if (options.docker) write("tmp/ismd5-installer-fixture/docker-present", "yes");
  if (options.compose) write("tmp/ismd5-installer-fixture/compose-present", "yes");
  const env = { ...process.env, ISMD5_INSTALLER_TESTING: "1", ISMD5_INSTALLER_TEST_ROOT: root };
  function run(args = ["--dry-run", "--json", "--domain", "lab.example.com"]) {
    return spawnSync("bash", [entry, ...args], { encoding: "utf8", env });
  }
  function deps() {
    return spawnSync("python3", [provision, "--domain", "lab.example.com", "--dry-run", "--json"], {
      encoding: "utf8",
      env
    });
  }
  return { root, write, run, deps };
}

for (const [id, version, family, manager, codename, dockerRepo] of [
  ["ubuntu", "22.04", "debian", "apt", "jammy", "ubuntu"],
  ["ubuntu", "24.04", "debian", "apt", "noble", "ubuntu"],
  ["ubuntu", "26.04", "debian", "apt", "resolute", "ubuntu"],
  ["debian", "12", "debian", "apt", "bookworm", "debian"],
  ["debian", "13", "debian", "apt", "trixie", "debian"],
  ["almalinux", "9", "rhel", "dnf", "el9", "centos"],
  ["almalinux", "9.8", "rhel", "dnf", "el9", "centos"]
]) {
  test(`OS profile ${id} ${version} is supported by Docker preflight`, t => {
    const a = fixture(t, id, version);
    const out = a.run();
    assert.equal(out.status, 0, out.stderr + out.stdout);
    const j = JSON.parse(out.stdout);
    assert.equal(j.status, "pass");
    assert.equal(j.host.osSupported, true);
    assert.equal(j.host.packageManager, manager);
    assert.equal(j.host.codename, codename);
    assert.equal(j.host.dockerRepo, dockerRepo);
    assert.equal(j.host.os, id);
    assert.equal(j.changesApplied, false);
    assert.match(j.proposedActions.join(" "), /ismd5-standalone/);
    const dep = a.deps();
    assert.equal(dep.status, 0, dep.stderr);
    const plan = JSON.parse(dep.stdout);
    assert.equal(plan.host.osFamily, family);
    assert.equal(plan.docker.packageManager, manager);
    assert.equal(plan.docker.repository, dockerRepo);
    assert.equal(plan.installationPerformed, false);
    assert.equal(plan.packageOperationsPerformed, false);
    assert.equal(plan.docker.action, "install-after-approval");
  });
}

for (const [id, version] of [
  ["ubuntu", "20.04"],
  ["ubuntu", "25.10"],
  ["ubuntu", "26.10"],
  ["debian", "11"],
  ["debian", "14"],
  ["almalinux", "8.10"],
  ["almalinux", "10.0"],
  ["rocky", "9.5"],
  ["linuxmint", "22"]
]) {
  test(`unsupported ${id} ${version} remains blocked; ID_LIKE ignored`, t => {
    const a = fixture(t, id, version);
    const out = a.run();
    assert.equal(out.status, 3);
    const j = JSON.parse(out.stdout);
    assert.equal(j.host.osSupported, false);
    assert.match(j.blockers.join(" "), /Unsupported OS/);
    assert.equal(j.changesApplied, false);
    const deps = a.deps();
    assert.equal(deps.status, 3);
    assert.equal(JSON.parse(deps.stdout).installationPerformed, false);
  });
}

test("AlmaLinux enforces known SELinux status without turning SELinux off", t => {
  const a = fixture(t, "almalinux", "9.8", { selinux: "unknown" });
  const result = a.run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /Cannot determine AlmaLinux SELinux status/);
  a.write("tmp/ismd5-installer-fixture/selinux", "Enforcing");
  const ok = a.run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).host.selinux, "Enforcing");
  assert.match(JSON.parse(ok.stdout).warnings.join(" "), /stays enabled/);
});

test("AlmaLinux httpd listener blocks competing Nginx even when binary is installed", t => {
  const a = fixture(t, "almalinux", "9.8");
  a.write("usr/sbin/httpd", "binary");
  fs.chmodSync(path.join(a.root, "usr/sbin/httpd"), 0o755);
  a.write("tmp/ismd5-installer-fixture/sockets", 'LISTEN 0 512 *:80 *:* users:(("httpd",pid=4))\n');
  const result = a.run();
  assert.equal(result.status, 3);
  assert.match(result.stdout, /Port 80 is owned by Apache/);
});

test("Debian with aaPanel reuses Nginx and does not plan another webserver", t => {
  const a = fixture(t, "debian", "13");
  a.write("www/server/panel/data/port.pl", "8888\n");
  a.write("www/server/nginx/sbin/nginx", "binary");
  fs.chmodSync(path.join(a.root, "www/server/nginx/sbin/nginx"), 0o755);
  const result = a.run();
  assert.equal(result.status, 0, result.stdout);
  assert.equal(JSON.parse(result.stdout).host.nginx, "aapanel");
  assert.match(JSON.parse(result.stdout).proposedActions.join(" "), /Reuse existing aaPanel Nginx/);
});

test("existing Docker+Compose is reused; no package installation plan", t => {
  const a = fixture(t, "almalinux", "9.8", { docker: true, compose: true });
  const result = a.deps();
  assert.equal(result.status, 0, result.stderr);
  const j = JSON.parse(result.stdout);
  assert.equal(j.docker.action, "reuse-existing");
  assert.deepEqual(j.docker.commandsForReview, []);
  assert.equal(j.packageOperationsPerformed, false);
});

test("Docker without Compose requires manual plugin review and is not replaced", t => {
  const a = fixture(t, "debian", "12", { docker: true });
  const result = a.deps();
  assert.equal(result.status, 0);
  const j = JSON.parse(result.stdout);
  assert.equal(j.docker.action, "manual-compose-plugin-review");
  assert.deepEqual(j.docker.commandsForReview, []);
});

test("existing Fleet blocks distro installer even on supported AlmaLinux", t => {
  const a = fixture(t, "almalinux", "9.8");
  a.write("tmp/ismd5-installer-fixture/existing-fleet", "old managed container\n");
  const result = a.deps();
  assert.equal(result.status, 3);
  assert.match(JSON.parse(result.stdout).blockers.join(" "), /Fleet/);
});

test("a prior fleet unit or standalone installation blocks a second project", t => {
  for (const file of ["etc/systemd/system/quangit-fleet-watch.service", "srv/quangit-standalone/owner.json"]) {
    const a = fixture(t, "debian", "12");
    a.write(file, "existing fixture");
    const result = a.deps();
    assert.equal(result.status, 3, file);
    assert.match(JSON.parse(result.stdout).blockers.join(" "), /Fleet|existing|Standalone/i);
  }
});
test("invalid domain, apply attempt, unknown option blocked before host modifications", t => {
  const a = fixture(t, "ubuntu", "24.04");
  for (const args of [
    ["--domain", "bad;echo", "--dry-run"],
    ["--domain", "lab.example.com", "--apply"],
    ["--domain", "lab.example.com", "--experimental-lab"]
  ]) {
    const result = spawnSync("python3", [provision, ...args], {
      encoding: "utf8",
      env: { ...process.env, ISMD5_INSTALLER_TESTING: "1", ISMD5_INSTALLER_TEST_ROOT: a.root }
    });
    assert.notEqual(result.status, 0);
  }
});

test("APT repository template uses approved codename, real line breaks and scoped key", t => {
  const a = fixture(t, "debian", "13");
  const result = a.deps();
  assert.equal(result.status, 0);
  const plan = JSON.parse(result.stdout);
  const source = plan.docker.aptSourceContentForReview;
  assert.deepEqual(source.split("\n").filter(Boolean), [
    "Types: deb",
    "URIs: https://download.docker.com/linux/debian",
    "Suites: trixie",
    "Components: stable",
    "Architectures: amd64",
    "Signed-By: /etc/apt/keyrings/docker.asc"
  ]);
  assert.equal(plan.docker.gpgKeyMustBeVerified, true);
});

test("AlmaLinux Docker package plan requires review of official CentOS repo and GPG key", t => {
  const a = fixture(t, "almalinux", "9.8");
  const result = a.deps();
  assert.equal(result.status, 0);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.docker.packageManager, "dnf");
  assert.ok(
    JSON.stringify(plan.docker.commandsForReview).includes("https://download.docker.com/linux/centos/docker-ce.repo")
  );
  assert.equal(plan.docker.gpgKeyMustBeVerified, true);
  assert.equal(plan.packageOperationsPerformed, false);
});
