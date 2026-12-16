"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const Y = require("yjs");
const editor = require("../../services/codeEditor");
const User = require("../../models/User");
const access = require("../../services/codeEditorAccess");
const roomText = require("../../services/codeEditorRoomText");
function user(letter, name) {
  return {
    user: { role: "admin", username: name, _id: letter.repeat(24) },
    authSessionId: letter.repeat(24),
    adminActionContext: { device: letter.repeat(24) }
  };
}
const owner = user("a", "owner"),
  guest = user("b", "partner"),
  outsider = user("c", "other");
async function setup(t, role = "edit") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "room-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const active = new Set([owner, guest, outsider]);
  t.mock.method(access, "verify", async req => {
    const match = [...active].find(x => x.authSessionId === req.authSessionId);
    if (!match) throw new (require("../../services/appError"))(403, "errors.forbidden");
    return match;
  });
  t.mock.method(User, "findOne", () => ({ lean: async () => guest.user }));
  const service = editor.createService(dir);
  const rooms = service.rooms;
  const name = "shared.txt";
  await service.create(owner.user._id, { path: name });
  const saved = await service.save(owner.user._id, {
    ...(await service.read(owner.user._id, name)),
    content: "hi\r\n"
  });
  const input = { path: name, revision: saved.revision, username: "partner", approved: true, role };
  const { id } = await rooms.action(owner, "create", input);
  const action = (who, op, body = {}) => rooms.action(who, op, { id, ...body });
  t.after(async () => {
    await action(owner, "close").catch(() => {});
  });
  const peer = who => {
    const socket = {
      connected: true,
      handshake: { headers: {} },
      data: {
        user: who.user,
        userId: who.user._id,
        authSessionId: who.authSessionId,
        adminAccessVerified: true,
        expiresAt: Date.now() + 300000
      },
      events: [],
      emit(_, data) {
        this.events.push(data);
      }
    };
    const doc = new Y.Doc();
    const file = doc.getText("file");
    const send = payload => rooms.packet(socket, { id, ...payload });
    const connect = async () => {
      const data = await send({ type: "subscribe", actor: doc.clientID });
      Y.applyUpdate(doc, data.state);
      return data;
    };
    const change = value => {
      const vector = Y.encodeStateVector(doc);
      file.insert(0, value);
      return { type: "change", update: Y.encodeStateAsUpdate(doc, vector), position: value.length };
    };
    return { socket, file, send, connect, change };
  };
  return { id, service, rooms, active, name, input, action, peer, a: peer(owner), b: peer(guest) };
}
test("two clients converge after offline edits and duplicate delivery; copying requires explicit draft review", async t => {
  const { a, b, action, service, name } = await setup(t);
  await action(guest, "join");
  await a.connect();
  await b.connect();
  assert.equal(b.file.toString(), "hi\n");
  await b.send({ type: "detach" });
  const pending = b.change("offline");
  await a.send(a.change("online"));
  await b.connect();
  const accepted = await b.send(pending);
  assert.equal((await b.send(pending)).revision, accepted.revision);
  await a.connect();
  assert.equal(a.file.toString(), b.file.toString());
  for (const value of ["offline", "online"]) assert.equal(a.file.toString().split(value).length, 2);
  await b.send({ type: "cursor", position: 2 });
  assert.equal(a.socket.events.at(-1).position, 2);
  const locked = await action(owner, "lock", { revision: accepted.revision });
  assert.ok(locked.locked);
  assert.deepEqual(await a.send(a.change("no")), { error: "locked", revision: locked.revision });
  const plan = await action(guest, "copy", { revision: locked.revision });
  assert.equal(plan.kind, "room");
  await assert.rejects(service.read(guest.user._id, name), /missing/);
  await service.commitBatch(guest.user._id, plan.id, false, guest);
  assert.equal((await service.read(guest.user._id, name)).content, b.file.toString().replace("\n", "\r\n"));
  assert.equal((await service.read(owner.user._id, name)).content, "hi\r\n");
  await service.commitBatch(guest.user._id, plan.id, true);
  await assert.rejects(service.read(guest.user._id, name), /missing/);
});
test("invite and account isolation, read-only membership and immediate revocation", async t => {
  const { action, a, b, peer, rooms, service, input } = await setup(t, "view");
  await assert.rejects(rooms.action(owner, "create", { ...input, approved: false }), /denied/);
  await assert.rejects(rooms.action(owner, "create", { ...input, revision: "0".repeat(64) }), /conflict/);
  await assert.rejects(action(outsider, "join"), /denied/);
  await assert.rejects(peer(guest).connect(), /denied/);
  const branch = await service.createBranch(owner.user._id, { name: "separate" });
  await assert.rejects(
    service.withBranch(owner.user._id, branch.id, () => action(owner, "join")),
    /denied/
  );
  await action(guest, "join");
  await a.connect();
  await b.connect();
  await assert.rejects(b.send(b.change("no")), /denied/);
  await assert.rejects(action(guest, "copy", { revision: 0 }), /denied/);
  await assert.rejects(action(guest, "lock", { revision: 0 }), /denied/);
  await action(owner, "revoke");
  assert.equal(b.socket.events.at(-1).type, "revoked");
  await assert.rejects(b.connect(), /denied/);
  await assert.rejects(action(guest, "join"), /denied/);
  await a.send(a.change("private"));
  assert.equal(b.socket.events.at(-1).type, "revoked");
});
test("recheck recipients before sending changes and before committing a prepared copy", async t => {
  const { a, b, active, action, service } = await setup(t);
  await action(guest, "join");
  await a.connect();
  await b.connect();
  const plan = await action(guest, "copy", { revision: 0 });
  active.delete(guest);
  await a.send(a.change("protected"));
  assert.equal(b.socket.events.at(-1).type, "revoked");
  assert.equal(
    b.socket.events.some(p => p.type === "change"),
    false
  );
  await assert.rejects(service.commitBatch(guest.user._id, plan.id, false, guest), /forbidden/);
  active.add(guest);
  await assert.rejects(service.commitBatch(guest.user._id, plan.id, false, guest), /room_stale/);
});
test("revoking the invitation invalidates an uncommitted room diff before the next read or write", async t => {
  const { action, service, name } = await setup(t);
  await action(guest, "join");
  await action(owner, "lock", { revision: 0 });
  const plan = await action(guest, "copy", { revision: 0 });
  const diff = () => service.batchDiff(guest.user._id, plan.id, name, false, guest);
  assert.equal((await diff()).modified, "hi\r\n");
  await action(owner, "revoke");
  await assert.rejects(diff(), /room_stale/);
  await assert.rejects(service.batchStatus(guest.user._id, plan.id, guest), /room_stale/);
  await assert.rejects(service.commitBatch(guest.user._id, plan.id, false, guest), /room_stale/);
  await assert.rejects(service.read(guest.user._id, name), /missing/);
});
test("accept only well-formed bounded text updates for the attached actor and root", () => {
  const doc = roomText.create("hello");
  for (const kind of ["map", "other", "nested", "large", "impostor"]) {
    const other = new Y.Doc();
    if (kind === "map") other.getMap("file").set("secret", "value");
    else if (kind === "nested") other.getText("file").insertEmbed(0, { html: "<p>" });
    else other.getText(kind === "other" ? "other" : "file").insert(0, kind === "large" ? "A".repeat(70000) : "edit");
    assert.throws(
      () => roomText.merge(doc, kind === "impostor" ? -1 : other.clientID, Y.encodeStateAsUpdate(other)),
      /room_update/
    );
  }
  assert.throws(() => roomText.merge(doc, 0, Buffer.from([1, 2, 3])), /room_update/);
  assert.equal(doc.getText("file").toString(), "hello");
});
