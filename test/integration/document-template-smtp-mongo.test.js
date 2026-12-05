"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  net = require("node:net"),
  mongoose = require("mongoose");
const { httpClient } = require("../helpers/core-client");
test(
  "chosen-recipient full HTML template tests use real SMTP and audit admission before sending",
  {
    timeout: 45000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async () => {
    const services = require("../../services"),
      Config = require("../../models/Config"),
      User = require("../../models/User"),
      Audit = require("../../models/AuditLog");
    const received = [],
      recipients = [],
      sockets = new Set();
    const smtp = net.createServer(socket => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.write("220 fixture ESMTP\r\n");
      let pending = "",
        data = false,
        content = [];
      socket.on("data", chunk => {
        pending += chunk.toString();
        let at;
        while ((at = pending.indexOf("\r\n")) >= 0) {
          const line = pending.slice(0, at);
          pending = pending.slice(at + 2);
          if (data) {
            if (line === ".") {
              data = false;
              received.push(content.join("\r\n"));
              content = [];
              socket.write("250 accepted\r\n");
            } else content.push(line);
            continue;
          }
          if (/^EHLO|^HELO/.test(line)) socket.write("250-fixture\r\n250 PIPELINING\r\n");
          else if (/^RCPT TO/.test(line)) {
            recipients.push(line);
            socket.write("250 OK\r\n");
          } else if (line === "DATA") {
            data = true;
            socket.write("354 End with dot\r\n");
          } else if (line === "QUIT") socket.end("221 Bye\r\n");
          else socket.write("250 OK\r\n");
        }
      });
    });
    await new Promise(resolve => smtp.listen(0, "127.0.0.1", resolve));
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_document_smtp" });
    let server;
    try {
      await mongoose.connection.dropDatabase();
      await Audit.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "smtp_host", value: "127.0.0.1", type: "string" },
        { key: "smtp_port", value: smtp.address().port, type: "number" },
        { key: "smtp_from_email", value: "studio@example.invalid", type: "string" }
      ]);
      await services.config.load();
      const user = await User.create({
        username: "nc_studio_mail",
        name: "Studio mail fixture",
        email: "admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "SMTP template fixture", ip: "127.0.0.1" });
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const client = await httpClient("http://127.0.0.1:" + server.address().port, session.token);
      const resource = "/api/admin/document-templates/email%3Averification",
        state = await client.request(resource);
      assert.equal(state.status, 200);
      const draft = {
        ...state.payload.data.draft,
        mode: "full",
        css: "h1{color:#123456}",
        html: {
          vi: '<!doctype html><html><head><meta name="x-studio" content="kept"></head><body><h1>NC-DEEP-HTML-VI {{name}}</h1><a href="{{link}}">Link</a></body></html>',
          en: '<html><head><meta name="x-studio" content="kept"></head><body><h1>NC-DEEP-HTML-EN {{name}}</h1><a href="{{link}}">Link</a></body></html>'
        }
      };
      const invalid = await client.request(resource + "/save", "POST", {
        revision: state.payload.data.revision,
        draft: { ...draft, html: { ...draft.html, en: "<main>Check your email</main>" } }
      });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.payload.messageKey, "layout.document_required_variable");
      const saved = await client.request(resource + "/save", "POST", {
        revision: state.payload.data.revision,
        draft: { ...draft, css: draft.css + " ".repeat(80 * 1024) }
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.payload).slice(0, 500));
      assert.ok(saved.payload.data.draft.css.length > 64 * 1024);
      for (const language of ["vi", "en"]) {
        const result = await client.request(resource + "/send-test", "POST", {
          draft,
          language,
          to: "chosen-recipient@example.invalid"
        });
        assert.equal(result.status, 200, JSON.stringify(result.payload));
        assert.deepEqual(result.payload.data, { transportOutcome: "accepted", deliveryStatus: "unknown" });
      }
      assert.equal(received.length, 2);
      assert.ok(recipients.every(line => line === "RCPT TO:<chosen-recipient@example.invalid>"));
      assert.match(received[0], /NC-DEEP-HTML-VI/);
      assert.match(received[1], /NC-DEEP-HTML-EN/);
      assert.match(received[0], /#123456/);
      assert.match(received[0], /x-studio/);
      const create = Audit.create;
      Audit.create = async () => {
        throw Error("controlled audit outage");
      };
      try {
        assert.equal(
          (
            await client.request(resource + "/send-test", "POST", {
              draft,
              language: "en",
              to: "chosen-recipient@example.invalid"
            })
          ).status,
          503
        );
      } finally {
        Audit.create = create;
      }
      assert.equal(received.length, 2, "audit outage cannot send another message");
      const logs = await Audit.find({ action: "email.template_test" }).lean();
      assert.ok(logs.length >= 2);
      assert.doesNotMatch(JSON.stringify(logs), /chosen-recipient@example.invalid/);
      assert.equal(
        (await client.request(resource + "/send-test", "POST", { draft, to: "not-an-address" })).status,
        400
      );
      assert.equal(received.length, 2);
    } finally {
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      services.smtpHealth?.stop?.();
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => smtp.close(resolve));
      await require("../../services/cache").stop();
      await require("../../services/backgroundWrites").drain({ assertLease() {} });
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
