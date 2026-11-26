"use strict";
module.exports = require("./unavailable").createAdapter("docker", [
  "docker.build",
  "docker.pull",
  "docker.push",
  "docker.restart",
  "docker.recreate",
  "docker.image.prune",
  "docker.cache.prune"
]);
