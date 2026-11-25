#!/usr/bin/env node
"use strict";

// Stage E3B4. Pure read-only comparison; Compose JSON can contain secrets,
// therefore NEVER print input, environment, volume paths or parsed objects.
const fs = require("node:fs");
const { isDeepStrictEqual } = require("node:util");

const REQUIRED_APP = ["addon-permissions", "app", "vps-manager"];
const REQUIRED_DATA = ["mongodb", "redis"];
const ALLOW_DIFFERENT = new Set([...REQUIRED_APP]);
const MAX_INPUT = 8 * 1024 * 1024;
function fail(code) {
  process.stderr.write("GHCR production plan BLOCKED: " + code + "\n");
  process.exit(1);
}
function opts(argv) {
  if (argv.length !== 12) fail("arguments_invalid");
  const result = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!["--current", "--base", "--candidate", "--sha", "--digest", "--repository"].includes(argv[i]) || result[argv[i]]) {
      fail("arguments_invalid");
    }
    result[argv[i]] = argv[i + 1];
  }
  if (Object.keys(result).length !== 6) fail("arguments_invalid");
  if (!/^[a-f0-9]{40}$/.test(result["--sha"]) || !/^sha256:[a-f0-9]{64}$/.test(result["--digest"])) {
    fail("release_identity_invalid");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(result["--repository"])) {
    fail("repository_invalid");
  }
  return result;
}
function read(path) {
  try {
    const st = fs.lstatSync(path);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_INPUT || st.size < 2) fail("compose_source_invalid");
    const obj = JSON.parse(fs.readFileSync(path, "utf8"));
    if (!obj || typeof obj !== "object" || !obj.services || !obj.volumes || !obj.networks) {
      fail("compose_structure_invalid");
    }
    return obj;
  } catch {
    fail("compose_source_invalid");
  }
}
function equal(a, b, code) {
  if (!isDeepStrictEqual(a, b)) fail(code);
}
function entries(obj) {
  return Object.keys(obj || {}).sort();
}
function noBuildAndPinned(c, service, image) {
  const svc = c.services[service];
  if (!svc || "build" in svc || svc.image !== image) fail("app_image_pin_invalid");
}
function withoutImageAndBuild(svc) {
  const v = { ...svc };
  delete v.image;
  delete v.build;
  return v;
}
function compare(current, base, candidate, sha, digest, repository) {
  // Never let an override create or remove a service, network or volume.
  equal(entries(base.services), entries(candidate.services), "service_set_changed");
  equal(entries(base.volumes), entries(candidate.volumes), "volume_set_changed");
  equal(entries(base.networks), entries(candidate.networks), "network_set_changed");
  equal(base.volumes, candidate.volumes, "volume_definition_changed");
  equal(base.networks, candidate.networks, "network_definition_changed");
  equal(base.name, candidate.name, "project_identity_changed");

  // Full rendered Compose cannot differ from its exact-main source except
  // for three intentional app-image references and removed app build contexts.
  for (const name of entries(base.services)) {
    const a = base.services[name];
    const b = candidate.services[name];
    if (ALLOW_DIFFERENT.has(name)) {
      equal(withoutImageAndBuild(a), withoutImageAndBuild(b), "app_service_semantics_changed");
    } else {
      equal(a, b, "non_app_service_changed");
    }
  }
  const image = "ghcr.io/" + repository + "@" + digest;
  for (const service of REQUIRED_APP) noBuildAndPinned(candidate, service, image);
  for (const service of REQUIRED_DATA) {
    if (!current.services[service] || !candidate.services[service]) fail("required_data_missing");
    equal(current.services[service], candidate.services[service], "live_database_or_redis_changed");
  }
  if (!current.services.app || !current.services["vps-manager"] || !current.services["addon-permissions"]) {
    fail("live_application_missing");
  }
  if (current.name !== candidate.name) fail("live_project_identity_changed");
  // All persistent volume definitions must retain the same project and names.
  equal(current.volumes, candidate.volumes, "live_volume_definitions_changed");
  for (const service of REQUIRED_APP) {
    equal(
      current.services[service].volumes || [],
      candidate.services[service].volumes || [],
      "live_app_storage_mounts_changed"
    );
  }
  const appPorts = candidate.services.app.ports || [];
  equal(current.services.app.ports || [], appPorts, "app_published_ports_changed");
  if (
    appPorts.length !== 1 ||
    appPorts[0].host_ip !== "127.0.0.1" ||
    Number(appPorts[0].published) !== 3000 ||
    Number(appPorts[0].target) !== 3000
  ) {
    fail("unsafe_host_port");
  }
  if ((candidate.services["vps-manager"].ports || []).length !== 0) {
    fail("worker_port_exposure");
  }
  if ((candidate.services["addon-permissions"].ports || []).length !== 0) {
    fail("permissions_port_exposure");
  }
  if (!sha) fail("release_identity_invalid");
  return {
    stage: "E3B4",
    state: "plan_only",
    production_activated: false,
    release_sha: sha,
    image_digest: digest,
    image: image,
    services: ["app", "addon-permissions", "vps-manager"],
    database_services_preserved: ["mongodb", "redis"],
    source_builds_removed: true,
    persistent_volumes_unchanged: true,
    live_database_definition_unchanged: true,
    live_app_storage_mounts_unchanged: true,
    published_ports_unchanged: true,
    actual_image_pull: false,
    actual_capacity_lease_reserved: false,
    actual_fleet_release_started: false,
    actual_migration_performed: false,
    actual_containers_restarted: false,
    activation_authorized: false
  };
}
if (require.main === module) {
  const o = opts(process.argv.slice(2));
  const report = compare(read(o["--current"]), read(o["--base"]), read(o["--candidate"]), o["--sha"], o["--digest"], o["--repository"]);
  process.stdout.write(JSON.stringify(report) + "\n");
}
module.exports = { compare };
