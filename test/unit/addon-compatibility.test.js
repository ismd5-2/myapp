"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const Addon = require("../../models/Addon");
const AddonNode = require("../../models/AddonNode");
const example = require("../../services/addons/example");
const manager = require("../../services/addons/manager");
const pkg = require("../../services/addons/package");
const replicas = require("../../services/addons/replicas");

test("the library keeps a compatible update available beside outdated and invalid installed entries", async t => {
  const { administration } = require("../../routers/addons");
  const route = administration.stack.find(layer => layer.route?.path === "/examples").route;
  const current = await example.manifest("personal-notes");
  const older = { ...current, core: "<1.0.0", version: "0.1.0", permissions: ["storage:own"] };
  const invalid = { ...(await example.manifest("url-shortener")), version: "bad-version" };
  const installed = [older, invalid].map(manifest => ({ _id: manifest.id, enabled: true, manifest }));
  t.mock.method(Addon, "find", () => ({ select: () => ({ lean: async () => installed }) }));
  const items = await route.stack.at(-1).handle({}, { apiSuccess: data => data });
  assert.deepEqual(
    items.map(item => item.id),
    example.ids()
  );
  const update = items.find(item => item.id === current.id);
  assert.equal(update.installedCore, older.core);
  assert.equal(update.coreVersion, require("../../package.json").version);
  assert.equal(update.installedCompatible, false);
  assert.equal(update.compatible, true);
  assert.equal(update.action, "update");
  assert.equal(update.enabled, true);
  assert.equal(update.capabilityDiff.requiresApproval, true);
  assert.equal(update.capabilityDiff.fingerprint, manager.policy(current, older).capabilityDiff.fingerprint);
  assert.equal(items.find(item => item.id === invalid.id).action, "blocked");
  const fresh = items.find(item => item.id === "file-manager");
  assert.equal(fresh.action, "install");
  assert.equal(fresh.installedCompatible, null);
  assert.ok(!("manifest" in fresh));
});

test("metadata inspection relaxes only the core version match, never validation or executable paths", async () => {
  const files = await example.packageFiles("process-probe");
  const old = { ...(await example.manifest("process-probe")), core: "<1.0.0" };
  files.set("addon.json", Buffer.from(JSON.stringify(old)));
  const archive = await example.archive(files);
  const metadata = await pkg.inspect(archive, { metadataOnly: true });
  assert.equal(pkg.compatible(metadata.manifest), false);
  assert.throws(() => pkg.manifest(metadata.manifest));
  assert.throws(() => manager.policy(metadata.manifest));
  await assert.rejects(pkg.inspect(archive), { i18nKey: "addons.invalid_package" });
  for (const changes of [{ core: "not a range" }, { apiVersion: 2 }, { permissions: ["not-declared"] }])
    assert.throws(() => pkg.manifest({ ...old, ...changes }, { metadataOnly: true }));
  files.delete(old.native.entry);
  await assert.rejects(pkg.inspect(await example.archive(files), { metadataOnly: true }), {
    i18nKey: "addons.invalid_package"
  });
});

test("report caches inspected samples but refreshes the registry, nodes, and shared and composite inputs", async t => {
  replicas.clear();
  t.after(replicas.clear);
  const id = "quick-share";
  const manifest = await example.manifest(id);
  const doc = { _id: id, digest: "current", manifest, enabled: true };
  const node = { _id: "peer", checkedAt: new Date(), items: [{ id, digest: doc.digest, state: "ready" }] };
  t.mock.method(Addon, "find", () => ({ sort: () => ({ lean: async () => [doc] }) }));
  t.mock.method(AddonNode, "find", () => ({ lean: async () => [node] }));
  t.mock.method(example, "ids", () => [id, "file-manager"]);
  const source = path.join(example.directory("_shared"), "assets/tool-space.css");
  const member = path.join(example.directory("pastebin"), "ui.js");
  const changed = new Set();
  const read = fs.readFile;
  t.mock.method(fs, "readFile", async (file, ...args) => {
    const bytes = await read(file, ...args);
    return changed.has(file) ? Buffer.concat([bytes, Buffer.from("\n/* updated */")]) : bytes;
  });
  const inspections = t.mock.method(pkg, "inspect");
  const builds = t.mock.method(example, "archive");
  const [first, concurrent] = await Promise.all([replicas.report(), replicas.report()]);
  assert.deepEqual(first.examples, concurrent.examples);
  assert.equal(first.installed[0].nodes[0].state, "ready");
  doc.enabled = false;
  node.items[0].state = "disabled";
  first.examples[0].permissions.push("not-cached");
  const next = await replicas.report();
  assert.equal(next.installed[0].enabled, false);
  assert.equal(next.installed[0].nodes[0].state, "disabled");
  assert.deepEqual(next.examples[0].permissions, manifest.permissions);
  assert.equal(inspections.mock.callCount(), 2);
  assert.equal(builds.mock.callCount(), 2);
  changed.add(source);
  const shared = await replicas.report();
  assert.notEqual(shared.examples[0].contentDigest, next.examples[0].contentDigest);
  assert.deepEqual(shared.examples[1], next.examples[1]);
  changed.add(member);
  const component = await replicas.report();
  assert.notEqual(component.examples[0].contentDigest, shared.examples[0].contentDigest);
  assert.equal(inspections.mock.callCount(), 4);
  assert.equal(builds.mock.callCount(), 4);
  assert.equal(component.examples[0].contentDigest, (await pkg.inspect(await example(id))).contentDigest);
});
