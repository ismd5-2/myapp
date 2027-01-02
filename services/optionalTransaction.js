"use strict";

// Production uses a replica set. Keep standalone development installs usable.
const topology = new WeakMap();
async function withOptionalTransaction(connection, write) {
  const client = connection.getClient();
  if (!topology.has(client)) {
    const hello = await connection.db.admin().command({ hello: 1 });
    topology.set(client, Boolean(hello.setName || hello.msg === "isdbgrid"));
  }
  return topology.get(client) ? connection.transaction(write) : write(null);
}

module.exports = withOptionalTransaction;
