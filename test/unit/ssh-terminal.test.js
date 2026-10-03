const test = require("node:test");
const assert = require("node:assert/strict");
const ssh = require("../../services/sshTerminal");

test("SSH terminal refuses non-admin sockets", async () => {
  await assert.rejects(
    ssh.connect({ id: "user-1", data: { role: "user", userId: "u1" } }, {}),
    error => error?.statusCode === 403
  );
});

test("SSH terminal validates connection input before opening a network session", async () => {
  const socket = {
    id: "admin-invalid",
    connected: true,
    data: { role: "admin", userId: "a1" },
    emit() {}
  };
  await assert.rejects(
    ssh.connect(socket, { host: "bad host", port: 22, username: "root", password: "x" }),
    error => error?.statusCode === 400
  );
  await assert.rejects(
    ssh.connect(socket, { host: "127.0.0.1", port: 22, username: "root" }),
    error => error?.statusCode === 400
  );
});
