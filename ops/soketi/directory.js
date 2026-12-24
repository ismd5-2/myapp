// SPDX-License-Identifier: AGPL-3.0-only
const http = require("node:http");
const { App } = require("./upstream/dist/app");
const boot = require("node:crypto").randomUUID();
let inflight = 0;

function request(route, body) {
  if (inflight >= 64) return Promise.reject(new Error("busy"));
  inflight++;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: "/run/realtime/core.sock",
        path: route,
        method: "POST",
        signal: AbortSignal.timeout(900),
        agent: false
      },
      res => {
        let result = "";
        res.on("data", part => {
          result += part;
          if (result.length > 128000) res.destroy();
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            if (res.statusCode !== 200) throw new Error("unavailable");
            resolve(JSON.parse(result));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  }).finally(() => inflight--);
}

class Directory {
  constructor(server) {
    this.server = server;
  }
  async lookup(by, value) {
    const config = await request("/resolve", { by, value });
    if (!config) return null;
    // Include the revision in the adapter namespace. A newly issued key can never publish to old sockets.
    const app = new App({ ...config, id: config.id + "." + config.revision }, this.server);
    app.externalId = config.id;
    app.origins = config.origins;
    return app;
  }
  findByKey(key) {
    return this.lookup("key", key);
  }
  findById(id) {
    return this.lookup("appId", id);
  }
  async getAppSecret(id) {
    return (await this.findById(id))?.secret ?? null;
  }
  async valid(space) {
    const { active } = await request("/validate", { active: [space] });
    return active.includes(space);
  }
  sync(usage, active, engine) {
    return request("/sync", { boot, usage, active, engine });
  }
}
module.exports = Directory;
