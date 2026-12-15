"use strict";
const permissions = require("./permissionEngine");
const updater = require("./systemUpdates");
const AppError = require("./appError");
let pending;
function normalize(data) {
  const invalid = () => {
    throw new AppError(503, "errors.service_unavailable");
  };
  const check = (v, n = 240) => {
    if (typeof v !== "string" || v.length > n || /[\x00-\x1f\x7f]/.test(v)) invalid();
    return v;
  };
  const fields = (rows, n) => {
    if (!Array.isArray(rows) || rows.length > 100 || rows.some(r => !Array.isArray(r) || r.length !== n)) invalid();
    return rows;
  };
  if (
    !data ||
    typeof data.limited !== "boolean" ||
    !Number.isFinite(Date.parse(data.at)) ||
    Math.abs(Date.parse(data.at) - Date.now()) > 90000 ||
    !check(data.host, 160)
  )
    invalid();
  const refs = { images: new Map(), volumes: new Map(), networks: new Map() };
  function attach(type, key, name) {
    if (!check(key)) invalid();
    if (!refs[type].has(key)) refs[type].set(key, new Set());
    refs[type].get(key).add(name);
  }
  const compose = [];
  for (const [name, state, image, project, service, volumes, networks, policy, retries, restarts] of fields(
    data.usage,
    10
  )) {
    if (
      !["", "no", "always", "unless-stopped", "on-failure"].includes(policy) ||
      ![retries, restarts].every(n => Number.isSafeInteger(n) && n >= 0)
    )
      invalid();
    if (!check(name, 200) || !check(state, 24) || !/^sha256:[a-f0-9]{64}$/.test(image)) invalid();
    attach("images", image, name);
    for (const [type, list] of [
      ["volumes", volumes],
      ["networks", networks]
    ]) {
      if (!Array.isArray(list) || list.length > 128) invalid();
      for (const key of list) attach(type, key, name);
    }
    if (check(project ?? "") && check(service ?? ""))
      compose.push({
        name,
        project,
        service,
        state,
        image: image.slice(7, 19),
        policy: policy || "no",
        retries,
        restarts
      });
  }
  function row(type, key, label, description) {
    const usedBy = Array.from(refs[type].get(key) || []);
    return { label, description, usedBy };
  }
  const images = fields(data.images, 4).map(([id, repo, tag, size]) => {
    if (!/^sha256:[a-f0-9]{64}$/.test(check(id))) invalid();
    return row("images", id, check(repo, 300) + ":" + check(tag), id.slice(7, 19) + " · " + check(size, 30));
  });
  const volumes = fields(data.volumes, 2).map(([name, driver]) => row("volumes", check(name), name, check(driver)));
  const networks = fields(data.networks, 3).map(([name, driver, scope]) =>
    row("networks", check(name), name, check(driver) + " · " + check(scope))
  );
  return {
    host: data.host,
    window: require("./dockerMaintenance").current(data.host),
    at: data.at,
    limited: data.limited,
    available: Number.isSafeInteger(data.available) && data.available >= 0 ? data.available : null,
    images,
    volumes,
    networks,
    compose
  };
}
async function read(req) {
  if (req.user?.role !== "admin" || !permissions.can(req.user, "docker.read"))
    throw new AppError(403, "errors.forbidden");
  if (!pending)
    pending = updater
      .run("docker-resources")
      .then(normalize)
      .catch(() => {
        throw new AppError(503, "errors.service_unavailable");
      })
      .finally(() => {
        pending = null;
      });
  return pending;
}
module.exports = { normalize, read };
