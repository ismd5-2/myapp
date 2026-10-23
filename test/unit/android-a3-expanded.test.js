const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");
const source = file => fs.readFileSync(path.join(root, file), "utf8");

test("native A3 menu only includes server gated, fixed read-only API sections", () => {
  const contract = source("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  const sections = [
    ...contract.matchAll(/^\s{4}([A-Z_]+)\(AdminGroup\.\w+, (?:null|"[^"]+"), "(\/api\/admin[^"]*)"/gm)
  ];
  assert.equal(sections.length, 23);
  assert.equal(new Set(sections.map(item => item[2])).size, 23);
  assert.match(contract, /access\.available && \(grant == null \|\| access\.can\(grant\)\)/);
  assert.match(contract, /never render raw administrative JSON/);
  assert.doesNotMatch(contract, /password.*to|apiKey.*to|secret.*to/);
  assert.ok(sections.every(([, name, endpoint]) => name && endpoint.startsWith("/api/admin")));
});

test("every A3 screen label and group appears in both locale resources", () => {
  const menu = source("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  const resources = ["values", "values-vi"].map(v => source("android/native/app/src/main/res/" + v + "/strings.xml"));
  const refs = [...new Set([...menu.matchAll(/R\.string\.(admin_[a-z0-9_]+|metric_[a-z_]+)/g)].map(x => x[1]))];
  assert.ok(refs.length > 35);
  for (const key of refs) {
    assert.ok(
      resources.every(text => text.includes('name="' + key + '"')),
      key
    );
  }
});

test("read-only dashboard has section browsing, page guard, refresh and logout", () => {
  const ui = source("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  const state = source("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  assert.match(ui, /allowed\.filter \{ it\.group\s*==\s*group \}/);
  assert.match(ui, /section\.pageable/);
  assert.match(ui, /changePage\(1\)/);
  assert.match(state, /!state\.adminSection\.pageable/);
  assert.match(state, /state\.adminContent\?\.hasNext != true/);
  assert.match(state, /vm::refreshAdmin, vm::refresh, vm::logout/);
});

test("A3 network pagination remains bounded and GET-only", () => {
  const client = source("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const start = client.indexOf('fun adminContent(section: AdminSection, page: Int = 1, search: String = "")');
  const end = client.indexOf("fun updateAdminUser(expected:", start);
  assert.ok(start >= 0 && end > start);
  const flow = client.slice(start, end);
  assert.match(flow, /require\(page in 1\.\.10000\)/);
  assert.match(flow, /addQueryParameter\("limit", "20"\)/);
  assert.match(flow, /Request\.Builder\(\)\.url\(url\)\.header\("Accept", "application\/json"\)/);
  assert.doesNotMatch(flow, /\bpost\(|\bput\(|\bpatch\(|\bdelete\(/);
});

test("every native section matches the backend grant registry", () => {
  const policy = require("../../services/permissionEngine");
  const contract = source("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  const sections = contract
    .split("\n")
    .filter(line => line.includes("AdminGroup."))
    .map(line => line.match(/^\s+([A-Z_]+)\(AdminGroup\.\w+, (null|"[^"]+"), "([^"]+)"/))
    .filter(Boolean);
  assert.equal(sections.length, 23);
  for (const [, section, declared, endpoint] of sections) {
    const expected = declared === "null" ? null : declared.slice(1, -1);
    const actual = policy.forRequest({ originalUrl: endpoint, method: "GET" });
    assert.equal(actual, expected, section + " must use server's effective grant");
  }
});
