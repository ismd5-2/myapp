"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { checkAdminGuides, readProject } = require("../../scripts/check-admin-guides");

const original = readProject();
const clone = () => structuredClone(original);

test("every current System and Advanced System registration has an in-depth vi/en guide", () => {
  const result = checkAdminGuides(clone());
  assert.ok(result.system >= 16);
  assert.ok(result.advanced >= 18);
  assert.deepEqual(result.locales, ["vi", "en"]);
});

test("new System view without a vi/en guide fails immediately", () => {
  const project = clone();
  assert.ok(project.admin.includes('["cron", "Cron"]'));
  project.admin = project.admin.replace(
    '["cron", "Cron"]',
    '["futureOps", App.t("future.ops")],\n          ["cron", "Cron"]'
  );
  assert.throws(() => checkAdminGuides(project), /system_guide\.futureOps/);
});

test("new Advanced System coreTab without help and parent grant fails", () => {
  const project = clone();
  assert.ok(project.core.includes('["incidents", App.t("frontend.core_platform.incidents"), "incidents.read"]'));
  project.core = project.core.replace(
    '["incidents", App.t("frontend.core_platform.incidents"), "incidents.read"]',
    '["futureCore", App.t("future.core"), "future.read"],\n    ["incidents", App.t("frontend.core_platform.incidents"), "incidents.read"]'
  );
  assert.throws(() => checkAdminGuides(project), /core_help\.futureCore/);
});

test("missing translation or an incomplete control description fails validation", () => {
  const project = clone();
  delete project.en.system_guide.docker.steps;
  project.vi.core_help.cache.controls = "TODO";
  assert.throws(() => checkAdminGuides(project), /en system_guide\.docker\.steps/);
  assert.throws(() => checkAdminGuides(project), /vi core_help\.cache\.controls/);
});

test("guide must describe real operating steps, errors, and verification", () => {
  const project = clone();
  project.vi.system_guide.backups.steps = "1. Open the page\n2. Click";
  project.en.core_help.storage.checklist = "Done";
  assert.throws(() => checkAdminGuides(project), /system_guide\.backups\.steps/);
  assert.throws(() => checkAdminGuides(project), /core_help\.storage\.checklist/);
});

test("the automatic contextual help button must not be removed", () => {
  const project = clone();
  project.admin = project.admin.replace('App.t("system_guide.open")', 'App.t("unrelated")');
  project.core = project.core.replace('url.searchParams.set("guide", current)', "void current");
  assert.throws(() => checkAdminGuides(project), /tự gắn nút hướng dẫn/);
  assert.throws(() => checkAdminGuides(project), /nút hướng dẫn tự động/);
});

test("the help UI must continue to navigate with App.navigate and avoid raw HTML injection", () => {
  const project = clone();
  project.systemGuide += "\ncontainer.innerHTML = userProvided;";
  assert.throws(() => checkAdminGuides(project), /không HTML injection/);
});

test("the coverage contract rejects unregistered dynamic tab injection", () => {
  const project = clone();
  project.admin += "\ngroups.system.tabs.push(['undocumented', 'New']);";
  assert.throws(() => checkAdminGuides(project), /không chèn ngầm/);
});
