"use strict";
// Private stdin pipe to the host reconciler. Never send profiles to logs or a tty.
const mongoose = require("mongoose");
const { vpnProfiles } = require("../services/egress/store");
const { once } = require("node:events");
async function exportProfiles() {
  if (process.stdout.isTTY || process.argv[2] !== "--host-pipe") throw new Error("pipe_required");
  await mongoose.connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 5000,
    autoIndex: false,
    autoCreate: false
  });
  try {
    let separator = "[";
    for await (const profile of vpnProfiles()) {
      if (!process.stdout.write(separator + JSON.stringify(profile))) await once(process.stdout, "drain");
      separator = ",";
    }
    process.stdout.write(separator === "[" ? "[]" : "]");
  } finally {
    await mongoose.disconnect();
  }
}
exportProfiles().catch(() => {
  process.exitCode = 1;
});
