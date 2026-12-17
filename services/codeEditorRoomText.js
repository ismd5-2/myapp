"use strict";
const Y = require("yjs");
const AppError = require("./appError");
const limit = 64 * 1024,
  history = 192 * 1024;
const invalid = () => {
  throw new AppError(409, "code_editor.room_update");
};
function valid(text) {
  if (!text.isWellFormed() || /[\0\r]/.test(text) || Buffer.byteLength(text) > limit) invalid();
}
function create(content) {
  const doc = new Y.Doc();
  const text = content.replace(/\r\n?/g, "\n");
  valid(text);
  doc.getText("file").insert(0, text);
  return doc;
}
const state = doc => Buffer.from(Y.encodeStateAsUpdate(doc));
function merge(previous, actor, bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > history) invalid();
  // Only a participant's own plain text operations are accepted, never
  // another actor's structures, nested documents, maps or embedded objects.
  const draft = new Y.Doc();
  try {
    const { structs, ds } = Y.decodeUpdate(bytes);
    if (structs.length > 8192 || ds.clients.size > 128) invalid();
    let count = 0;
    for (const item of structs) {
      if (
        !(item instanceof Y.Item) ||
        item.id.client !== actor ||
        item.parentSub !== null ||
        (item.parent !== null && item.parent !== "file") ||
        (!(item.content instanceof Y.ContentString) && !(item.content instanceof Y.ContentDeleted)) ||
        (count += item.length) > history
      )
        invalid();
    }
    const before = state(previous);
    const text = draft.getText("file");
    Y.applyUpdate(draft, before);
    Y.applyUpdate(draft, bytes);
    if (draft.share.size !== 1 || draft.store.pendingStructs || draft.store.pendingDs) invalid();
    valid(text.toString());
    const after = state(draft);
    if (after.length > history) invalid();
    if (after.equals(before)) {
      draft.destroy();
      return previous;
    }
    return draft;
  } catch {
    draft.destroy();
    invalid();
  }
}
module.exports = { state, create, merge };
