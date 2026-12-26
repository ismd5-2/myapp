const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const ssh2 = require("ssh2");
const OriginalClient = ssh2.Client;
const clients = [];
class FakeClient extends EventEmitter {
  constructor() {
    super();
    clients.push(this);
    this.ended = false;
  }
  connect() {}
  shell(options, callback) {
    this.shellOptions = options;
    this.shellCallback = callback;
  }
  end() {
    if (!this.ended) {
      this.ended = true;
      this.emit("close");
    }
  }
}
ssh2.Client = FakeClient;
const ssh = require("../../services/sshTerminal");
ssh2.Client = OriginalClient;
const options = {
  host: "example.invalid",
  username: "test",
  password: "test-only",
  fingerprint: "SHA256:" + "a".repeat(43)
};
const socket = id => ({ id, connected: true, data: { role: "admin", userId: "test" }, emit: () => {} });

test("revoking a socket closes an SSH handshake and rejects delayed shell creation", async () => {
  const first = socket("pending");
  const pending = ssh.connect(first, options);
  first.data.sessionInvalid = true;
  ssh.close(first, { emit: false });
  await assert.rejects(pending, error => error.publicCode === "forbidden");
  assert.equal(clients[0].ended, true);
  const second = socket("shell");
  const opening = ssh.connect(second, options);
  const client = clients.at(-1);
  client.emit("ready");
  second.data.sessionInvalid = true;
  ssh.close(second, { emit: false });
  const stream = new EventEmitter();
  let ended = false;
  stream.end = () => {
    ended = true;
  };
  client.shellCallback(null, stream);
  await assert.rejects(opening, error => error.publicCode === "forbidden");
  assert.equal(ended, true);
});

test("late close from the old SSH client cannot close its replacement", async () => {
  const shared = socket("replacement");
  const previous = ssh.connect(shared, options);
  const old = clients.at(-1);
  const next = ssh.connect(shared, options);
  const fresh = clients.at(-1);
  await assert.rejects(previous);
  old.emit("close");
  assert.equal(fresh.ended, false);
  shared.data.sessionInvalid = true;
  ssh.close(shared, { emit: false });
  await assert.rejects(next, error => error.publicCode === "forbidden");
  assert.equal(fresh.ended, true);
});

test("the interactive SSH shell uses xterm-256color and supports narrow mobile resize", async () => {
  const current = socket("responsive-terminal");
  const opening = ssh.connect(current, options);
  const client = clients.at(-1);
  client.emit("ready");
  assert.equal(client.shellOptions.term, "xterm-256color");

  const stream = new EventEmitter();
  stream.end = () => {};
  stream.setWindow = (rows, cols) => {
    stream.lastDimensions = { rows, cols };
  };
  client.shellCallback(null, stream);
  assert.equal((await opening).connected, true);
  assert.equal(ssh.resize(current, { cols: 24, rows: 9 }), true);
  assert.deepEqual(stream.lastDimensions, { rows: 9, cols: 24 });
  assert.equal(ssh.resize(current, { cols: 9, rows: 3 }), true);
  assert.deepEqual(stream.lastDimensions, { rows: 8, cols: 20 });
  ssh.close(current, { emit: false });
});

test("delayed SSH output, stderr and close belong only to their original stream", async () => {
  const shared = socket("late-stream");
  const events = [];
  shared.emit = (...event) => events.push(event);
  const open = async () => {
    const pending = ssh.connect(shared, options);
    const client = clients.at(-1);
    client.emit("ready");
    const stream = new EventEmitter();
    stream.stderr = new EventEmitter();
    stream.end = () => {};
    client.shellCallback(null, stream);
    await pending;
    return stream;
  };
  const old = await open();
  const current = await open();
  old.emit("data", "old");
  old.stderr.emit("data", "old error");
  old.emit("close");
  current.emit("data", Buffer.from("new"));
  assert.deepEqual(events, [["ssh:output", "new"]]);
  current.emit("close");
  assert.deepEqual(events.at(-1), ["ssh:state", { connected: false, reason: "remote_closed" }]);
});
