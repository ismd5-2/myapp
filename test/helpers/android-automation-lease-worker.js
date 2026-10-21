"use strict";
const mongoose = require("mongoose");
const { reserve, release } = require("../../services/androidAutomationDeviceHost");
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    process.send({ type: "ready" });
    process.on("message", async message => {
      try {
        if (message.type === "reserve")
          process.send({ type: "reserved", token: await reserve(message.deviceId, message.session) });
        if (message.type === "release") {
          await release(message.deviceId, message.token);
          process.send({ type: "released" });
        }
      } catch (error) {
        process.send({ type: "rejected", code: error.code });
      }
    });
  })
  .catch(() => process.exit(1));
