"use strict";
const crypto = require("node:crypto");
const { serialize } = require("bson");
const AppError = require("./appError");
const digest = value => crypto.createHash("sha256").update(serialize(value)).digest("hex");
function ordered(indexes) {
  return [...indexes].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
async function inspect({ col, db, collection }) {
  const [indexes, rows] = await Promise.all([
    col.listIndexes({ maxTimeMS: 2000 }).toArray(),
    db.listCollections({ name: collection }, { maxTimeMS: 2000 }).toArray()
  ]);
  const metadata = rows[0];
  if (metadata?.type !== "collection" || !metadata.info?.uuid) throw new AppError(409, "database_trends.plan_changed");
  const scope = digest({ database: db.databaseName, collection, uuid: metadata.info.uuid, options: metadata.options });
  return { indexes, options: metadata.options || {}, scope, revision: digest({ scope, indexes: ordered(indexes) }) };
}
function matches(before, after, operation, name, key) {
  const other = state => ordered(state.indexes.filter(item => item.name !== name));
  if (before.scope !== after.scope || digest({ items: other(before) }) !== digest({ items: other(after) }))
    return false;
  const current = after.indexes.find(item => item.name === name);
  const existed = before.indexes.some(item => item.name === name);
  if (operation === "drop") return existed && !current;
  return (
    operation === "create" &&
    !existed &&
    !!current &&
    digest({ key: current.key }) === digest({ key }) &&
    !current.unique &&
    !current.hidden &&
    !current.sparse &&
    !current.partialFilterExpression &&
    current.expireAfterSeconds === undefined &&
    digest({ collation: current.collation }) === digest({ collation: before.options.collation })
  );
}
function assertRevision(input, before) {
  if (input !== undefined && input !== before.revision) throw new AppError(409, "database_trends.plan_changed");
}
module.exports = { inspect, matches, assertRevision };
