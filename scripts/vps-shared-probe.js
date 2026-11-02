"use strict";
const fs = require("node:fs"),
  probe = require("../services/vpsSharedProbe");
const timer = setTimeout(() => {
  process.stdout.write(JSON.stringify({ error: { code: "shared_probe_timeout" } }) + "\n");
  process.exit(0);
}, 15000);
(async () => {
  try {
    const body = fs.readFileSync(0, "utf8");
    if (Buffer.byteLength(body) > 4096) throw Object.assign(new Error(), { code: "invalid_probe" });
    process.stdout.write(JSON.stringify(await probe.run(JSON.parse(body))) + "\n");
  } catch (cause) {
    process.stdout.write(
      JSON.stringify({ error: { code: /^[a-z_]{3,100}$/.test(cause.code || "") ? cause.code : "invalid_probe" } }) +
        "\n"
    );
  } finally {
    clearTimeout(timer);
  }
})();
