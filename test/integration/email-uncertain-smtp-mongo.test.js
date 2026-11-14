"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  net = require("node:net"),
  mongoose = require("mongoose");
const email = require("../../services/email"),
  outbox = require("../../services/emailOutbox");
const Config = require("../../models/Config"),
  Outbox = require("../../models/EmailOutbox"),
  Log = require("../../models/EmailLog");
const Health = require("../../models/SmtpHealth"),
  Sample = require("../../models/SmtpHealthSample");
test(
  "real SMTP uncertainty and receipt failures do not automatically resend accepted mail",
  {
    timeout: 45000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI.replace(/app_ci$/, "app_ci_nc_mail_uncertain"));
    const sockets = new Set();
    let received = 0,
      mode = "accept";
    const server = net.createServer(socket => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.write("220 fixture ESMTP\r\n");
      let pending = "",
        data = false;
      socket.on("data", chunk => {
        pending += chunk.toString();
        let at;
        while ((at = pending.indexOf("\r\n")) >= 0) {
          const line = pending.slice(0, at);
          pending = pending.slice(at + 2);
          if (data) {
            if (line === ".") {
              data = false;
              received++;
              if (mode === "disconnect") socket.destroy();
              else socket.write("250 accepted\r\n");
            }
            continue;
          }
          if (/^EHLO|^HELO/.test(line)) socket.write("250-fixture\r\n250 PIPELINING\r\n");
          else if (/^MAIL FROM|^RCPT TO|^RSET/.test(line)) socket.write("250 OK\r\n");
          else if (line === "DATA") {
            data = true;
            socket.write("354 End with dot\r\n");
          } else if (line === "QUIT") socket.end("221 Bye\r\n");
          else socket.write("250 OK\r\n");
        }
      });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Config.init(), Outbox.init(), Log.init(), Health.init(), Sample.init()]);
      await Config.create([
        { key: "smtp_host", value: "127.0.0.1", type: "string" },
        { key: "smtp_port", value: server.address().port, type: "number" },
        { key: "smtp_from_email", value: "fixture@example.invalid", type: "string" }
      ]);
      await require("../../services/config").load();
      const message = {
        to: "recipient@example.invalid",
        subject: "Fixture",
        text: "Fixture",
        html: "<p>Fixture</p>",
        preformatted: true
      };
      const accepted = await outbox.enqueue(message);
      const create = Sample.create;
      Sample.create = async () => {
        throw Error("telemetry_unavailable");
      };
      try {
        await outbox.tick();
      } finally {
        Sample.create = create;
      }
      assert.equal(received, 1);
      assert.equal((await Outbox.findById(accepted.id)).status, "sent");
      const log = await Log.findOne({ outboxId: accepted.id }).lean();
      assert.equal(log.transportOutcome, "accepted");
      assert.equal(log.deliveryStatus, "unknown");
      mode = "disconnect";
      const uncertain = await outbox.enqueue(message);
      await outbox.tick();
      assert.equal(received, 2);
      assert.equal((await Outbox.findById(uncertain.id)).status, "unknown");
      await outbox.tick();
      assert.equal(received, 2);
      await assert.rejects(outbox.act(uncertain.id, "retry"), { statusCode: 409 });
      mode = "accept";
      await outbox.act(uncertain.id, "retry", { acknowledgeDuplicateRisk: true });
      await outbox.tick();
      assert.equal(received, 3);
      assert.equal((await Outbox.findById(uncertain.id)).status, "sent");
      const missingReceipt = await outbox.enqueue(message),
        update = Outbox.updateOne;
      let fault = true;
      Outbox.updateOne = function (where, change, options) {
        if (String(where._id) === missingReceipt.id && change?.$set?.status === "sent" && fault) {
          fault = false;
          return Promise.reject(Error("receipt_unavailable"));
        }
        return update.call(this, where, change, options);
      };
      try {
        await outbox.tick();
      } finally {
        Outbox.updateOne = update;
      }
      assert.equal(received, 4);
      assert.equal((await Outbox.findById(missingReceipt.id)).status, "unknown");
      await outbox.tick();
      assert.equal(received, 4);
      const lostWorker = await outbox.enqueue(message);
      await Outbox.updateOne(
        { _id: lostWorker.id },
        { $set: { status: "running", leaseOwner: "gone", leaseUntil: new Date(0) } }
      );
      await outbox.tick();
      assert.equal((await Outbox.findById(lostWorker.id)).status, "unknown");
      assert.equal(received, 4);
    } finally {
      await outbox.stop();
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
