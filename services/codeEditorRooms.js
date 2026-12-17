"use strict";
// Two-person pilot. A room has a single authority in this server process.
// Neither terminal events nor private Monaco models are routed through it.
const { randomBytes } = require("node:crypto");
const policy = require("./adminEditorPolicy");
const branch = require("./codeEditorBranches");
const access = require("./codeEditorAccess");
const trust = require("./adminDeviceTrust");
const permissions = require("./adminPermissions");
const User = require("../models/User");
const text = require("./codeEditorRoomText");
const event = "code-editor:room";
const ttl = 30 * 60000;
const idOf = req => String(req.user._id);
const device = req => String(req.adminActionContext.device);
const same = (member, req) =>
  member.account === idOf(req) && member.session === String(req.authSessionId) && member.device === device(req);
function member(req, role) {
  return {
    account: idOf(req),
    session: String(req.authSessionId),
    device: device(req),
    name: req.user.username || req.user.name,
    role,
    workspace: branch.id(),
    admin: req.user.role === "admin",
    socket: null,
    position: 0
  };
}
module.exports = function createRooms({ read, relative, fail, hash, source, batches, workspaceBase, branches }) {
  const rooms = new Map();
  const denied = () => fail("room_denied", 403);
  const lookup = id => {
    const room = rooms.get(id);
    if (!room || Date.now() >= room.expiresAt) denied();
    return room;
  };
  const members = room => [room.owner, room.guest].filter(Boolean);
  function inspect(room, person) {
    const peer = members(room).find(p => p !== person);
    return {
      id: room.id,
      path: room.path,
      role: person.role,
      revision: room.revision,
      locked: room.locked,
      expiresAt: room.expiresAt,
      workspace: room.workspaceName,
      base: room.base,
      peer: peer
        ? { name: peer.name, role: peer.role, online: !!peer.socket?.connected, position: peer.position }
        : null
    };
  }
  function sendPresence(room) {
    for (const p of members(room)) {
      if (p.socket?.connected) p.socket.emit(event, { type: "presence", ...inspect(room, p) });
    }
  }
  function detach(person, reason) {
    const socket = person?.socket;
    if (!socket) return;
    if (reason && socket.connected) socket.emit(event, { id: socket.data.editorRoom, type: reason });
    delete socket.data.editorRoom;
    person.socket = null;
  }
  function close(room) {
    if (!rooms.delete(room.id)) return;
    clearTimeout(room.timer);
    room.doc.destroy();
    for (const p of members(room)) detach(p, "ended");
  }
  function remove(room, person) {
    if (person === room.owner) return close(room);
    detach(room.guest, "revoked");
    room.guest = null;
    room.invited = null;
    sendPresence(room);
  }
  function unlink(socket, revoke = false) {
    const room = rooms.get(socket.data.editorRoom);
    const person = room && members(room).find(p => p.socket === socket);
    if (!person) return;
    if (revoke) return remove(room, person);
    detach(person);
    sendPresence(room);
  }
  // Branch directories belong to individual users. Compare only the creator's
  // source and branch base, never switch a guest into the creator's draft.
  async function validate(room, force = false) {
    const host = room.owner;
    const currentSource = await source(host.account, force);
    const base = await policy.run({ role: host.admin ? "admin" : "user" }, () =>
      branches.api.withBranch(host.account, host.workspace, () => workspaceBase(host.account))
    );
    if (currentSource !== room.source || base !== room.base) {
      close(room);
      fail("release_target_changed", 409);
    }
    lookup(room.id);
  }
  const serial = (room, work) => {
    const next = room.jobs.then(work);
    room.jobs = next.catch(() => {});
    return next;
  };
  async function create(req, data) {
    if (process.env.CODE_EDITOR_COLLABORATION === "off") fail("room_disabled", 409);
    if (rooms.size >= 24 || [...rooms.values()].filter(room => room.owner.account === idOf(req)).length >= 3)
      fail("busy", 409);
    const path = relative(data.path);
    if (
      data.approved !== true ||
      !["view", "edit"].includes(data.role) ||
      typeof data.username !== "string" ||
      !data.username.trim() ||
      data.username.length > 100
    )
      denied();
    const target = await User.findOne({ username: data.username.trim().toLowerCase() }).lean();
    if (!target || String(target._id) === idOf(req) || !permissions.can(target, "layout.code")) denied();
    const owner = member(req, "owner");
    const identity = await source(owner.account, true);
    const file = await batches.barrier(owner.account, false, () => read(owner.account, path));
    if (data.revision !== file.revision) fail("conflict", 409);
    const base = await workspaceBase(owner.account);
    const room = {
      id: randomBytes(24).toString("hex"),
      owner,
      path,
      doc: text.create(file.content),
      source: identity,
      invited: String(target._id),
      permission: data.role,
      revision: 0,
      base,
      locked: false,
      expiresAt: Date.now() + ttl,
      eol: file.content.includes("\r\n") ? "\r\n" : "\n",
      jobs: Promise.resolve(),
      workspaceName: branch.current()?.name || ""
    };
    rooms.set(room.id, room);
    room.timer = setTimeout(() => close(room), ttl);
    room.timer.unref();
    return inspect(room, owner);
  }
  const copyBinding = (room, person) =>
    hash(JSON.stringify([room.id, room.revision, person.account, person.role, person.workspace]));
  async function verifyCopy(owner, binding, req) {
    if (!req || idOf(req) !== String(owner)) denied();
    const active = await access.verify(req);
    for (const room of rooms.values()) {
      const p = members(room).find(member => same(member, active) && member.workspace === branch.id());
      if (!p || p.role === "view" || binding !== copyBinding(room, p)) continue;
      await validate(room, true);
      if (members(room).includes(p) && binding === copyBinding(room, p)) return;
    }
    fail("room_stale", 409);
  }
  async function snapshot(room, person) {
    if (person.role === "view") denied();
    const content = room.doc.getText("file").toString().replace(/\n/g, room.eol);
    const owner = person.account;
    return batches.barrier(owner, true, async dir => {
      const file = await read(owner, room.path).catch(error => {
        if (error.i18nKey !== "code_editor.missing" && error.code !== "ENOENT") throw error;
        return { revision: null };
      });
      if (!members(lookup(room.id)).includes(person)) denied();
      return batches.prepare(owner, dir, "room", [{ path: room.path, revision: file.revision, content }], 0, {
        expiresAt: room.expiresAt,
        proof: copyBinding(room, person)
      });
    });
  }
  async function action(req, operation, input) {
    const active = await access.verify(req);
    if (operation === "create") return create(active, input);
    const room = lookup(input.id);
    return serial(room, async () => {
      let person = members(room).find(p => same(p, active));
      if (operation === "join" && !person) {
        if (room.invited !== idOf(active) || room.guest || room.locked) denied();
        await validate(room, true);
        if (room.invited !== idOf(active) || room.guest || room.locked) denied();
        room.guest = person = member(active, room.permission);
      }
      if (!person || person.workspace !== branch.id()) denied();
      if (operation === "leave" || operation === "close" || operation === "revoke") {
        if (operation !== "leave" && person !== room.owner) denied();
        if (operation === "revoke") remove(room, room.guest);
        else remove(room, person);
        return { closed: true };
      }
      await validate(room, true);
      if (!members(room).includes(person)) denied();
      if (operation === "join") return inspect(room, person);
      if (input.revision !== room.revision) fail("room_stale", 409);
      if (operation === "lock" && person === room.owner) {
        room.locked = true;
        sendPresence(room);
        return inspect(room, person);
      }
      if (operation === "copy") return snapshot(room, person);
      denied();
    });
  }
  async function authorize(socket, recent) {
    const data = socket.data;
    if (
      !socket.connected ||
      data.sessionInvalid ||
      !data.userId ||
      !data.adminAccessVerified ||
      !data.authSessionId ||
      !(Date.now() < data.expiresAt) ||
      !permissions.can(data.user, "layout.code")
    )
      denied();
    return access.verify(trust.socketRequest(data.user, data.authSessionId, socket), { recent });
  }
  async function packet(socket, input) {
    const room = lookup(input?.id);
    const person = members(room).find(
      p => p.account === String(socket.data.userId) && p.session === String(socket.data.authSessionId)
    );
    if (!person) denied();
    if (input.type === "detach" && person.socket === socket) {
      unlink(socket);
      return { ok: true };
    }
    return serial(room, async () => {
      const subscribing = input.type === "subscribe";
      const editing = input.type === "change";
      if (!subscribing && (socket !== person.socket || !["cursor", "change"].includes(input.type))) denied();
      if (editing && person.role === "view") denied();
      const req = await authorize(socket, subscribing || editing);
      if (!same(person, req)) denied();
      await validate(room);
      const other = members(room).find(p => p !== person);
      const peer = other?.socket;
      if (peer) {
        try {
          const live = await authorize(peer, false);
          if (!same(other, live)) denied();
        } catch (error) {
          if ([401, 403, 423].includes(error.statusCode)) remove(room, other);
          else throw error;
        }
      }
      if (!members(lookup(room.id)).includes(person) || !socket.connected) denied();
      if (subscribing) {
        const actor = input.actor;
        if (
          !Number.isSafeInteger(actor) ||
          actor <= 0 ||
          actor > 0xffffffff ||
          actor === room.doc.clientID ||
          actor === other?.actor ||
          (room.doc.store.clients.has(actor) && actor !== person.actor)
        )
          denied();
        if (socket.data.editorRoom && socket.data.editorRoom !== room.id) unlink(socket);
        if (person.socket !== socket) detach(person, "replaced");
        person.socket = socket;
        person.actor = actor;
        socket.data.editorRoom = room.id;
        sendPresence(room);
        return { ok: true, ...inspect(room, person), state: text.state(room.doc) };
      }
      if (person.socket !== socket) denied();
      if (editing) {
        // A freeze can race an in-flight edit. A verified editor must keep
        // the local copy, while a revoked participant must still be removed.
        if (room.locked) return { error: "locked", revision: room.revision };
        const next = text.merge(room.doc, person.actor, input.update);
        if (next !== room.doc) {
          room.doc.destroy();
          room.doc = next;
          room.revision++;
          if (peer && other.socket === peer)
            peer.emit(event, { type: "change", id: room.id, revision: room.revision, update: input.update });
        }
      }
      if (Number.isSafeInteger(input.position) && input.position >= 0) {
        person.position = Math.min(room.doc.getText("file").length, input.position);
        if (peer && other.socket === peer) peer.emit(event, { type: "cursor", id: room.id, position: person.position });
      }
      return { ok: true, revision: room.revision };
    });
  }
  function attach(io) {
    io?.on("connection", socket => {
      let pending = false;
      socket.on(event, async (input, ack) => {
        if (typeof ack !== "function") return;
        if (pending) return ack({ error: "busy" });
        pending = true;
        try {
          ack(await packet(socket, input));
        } catch (error) {
          const auth = error.i18nKey === "auth.reauthentication_required";
          if (
            !auth &&
            error.i18nKey !== "code_editor.room_denied" &&
            [401, 403, 423].includes(error.statusCode) &&
            socket.data.editorRoom === input?.id
          )
            unlink(socket, true);
          ack({
            error: auth
              ? "reauth"
              : error.i18nKey === "code_editor.room_update"
                ? "invalid"
                : error.statusCode === 403
                  ? "denied"
                  : "unavailable"
          });
        } finally {
          pending = false;
        }
      });
      socket.on("disconnect", () => unlink(socket));
    });
  }
  return { action, packet, attach, verifyCopy, revoke: socket => unlink(socket, true) };
};
