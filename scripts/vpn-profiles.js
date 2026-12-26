"use strict";
// Private stdin pipe to the host reconciler. Never send profiles to logs or a tty.
const mongoose = require("mongoose");
const { load } = require("../services/egress/store");
const { vpn } = require("../services/egress/policy");
async function exportProfiles() {
  if (process.stdout.isTTY || process.argv[2] !== "--host-pipe") throw new Error("pipe_required");
  await mongoose.connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 5000,
    autoIndex: false,
    autoCreate: false
  });
  try {
    const state = await load();
    process.stdout.write(JSON.stringify(state.profiles.filter(p => p.enabled && vpn(p))));
  } finally {
    await mongoose.disconnect();
  }
}
exportProfiles().catch(() => {
  process.exitCode = 1;
});
