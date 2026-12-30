"use strict";

const mongoose = require("mongoose");
const AppError = require("./appError");

const MAX_PAGE = 50;
const COMMAND_MS = 2500;
const SYSTEM_DATABASES = new Set(["admin", "config", "local"]);

// Authorization, FCM and database operations stay behind their scoped
// management services, including for users who can export other collections.
const privateCollection = name =>
  /^(?:facebook(?:setups|operations|messages|consents|nonces)|telegram.*|channelapirecords|zalocontrols|zaloconversations|zaloevents|zalocallbacks|zalooffsets|zaloassets|zalosegments|zaloarchives|zalobots|zalotargets|zalopins|zaloinboxes|zalodeliveries|zalometers|mcpflows|mcpclients|mcppolicies|mcpapprovals|mcpremotes|mcpagents|mcpdeskrecords|mcpdeskmeters|notifyvnfcmconfigs|notifyvnfcmlogs|databasequerytemplates|databaseprofilesamples|databaseindexsamples|databasejobs|databasetransferparts)$/i.test(
    name
  );
function page(query = {}) {
  const rawLimit = query.limit === undefined ? 20 : String(query.limit);
  const rawCursor = query.cursor === undefined ? "0" : String(query.cursor);
  if (!/^\d{1,2}$/.test(rawLimit) || !/^\d{1,7}$/.test(rawCursor)) {
    throw new AppError(400, "errors.validation");
  }
  const limit = Number(rawLimit);
  const offset = Number(rawCursor);
  if (limit < 1 || limit > MAX_PAGE || offset > 1000000) throw new AppError(400, "errors.validation");
  return { limit, offset };
}

function queryText(value) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > 100) throw new AppError(400, "errors.validation");
  return value.trim().toLocaleLowerCase();
}

function validateDatabase(value) {
  if (typeof value !== "string" || !value || value.length > 120 || /[\x00/\\$" ]/.test(value)) {
    throw new AppError(400, "errors.validation");
  }
  if (SYSTEM_DATABASES.has(value.toLowerCase())) throw new AppError(403, "errors.forbidden");
  return value;
}

function ready(connection) {
  if (connection.readyState !== 1 || !connection.db) throw new AppError(503, "errors.service_unavailable");
  return connection.db.databaseName;
}

function safeNumber(value) {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

async function available(connection) {
  const own = ready(connection);
  try {
    const result = await connection.db.admin().listDatabases({
      nameOnly: false,
      authorizedDatabases: true,
      maxTimeMS: COMMAND_MS
    });
    const names = (result.databases || [])
      .filter(item => typeof item.name === "string" && !SYSTEM_DATABASES.has(item.name.toLowerCase()))
      .map(item => ({
        name: item.name,
        sizeBytes: safeNumber(item.sizeOnDisk)
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { items: names, scope: "authorized" };
  } catch (error) {
    // Mongo users commonly have access to the application DB but not to listDatabases.
    if (error?.code === 13 || error?.codeName === "Unauthorized") {
      return { items: [{ name: own, sizeBytes: null }], scope: "current" };
    }
    throw new AppError(503, "errors.service_unavailable");
  }
}

async function databases(query = {}, connection = mongoose.connection) {
  const { limit, offset } = page(query);
  const q = queryText(query.q);
  const { items, scope } = await available(connection);
  const filtered = items.filter(item => item.name.toLocaleLowerCase().includes(q));
  return {
    items: filtered.slice(offset, offset + limit),
    nextCursor: offset + limit < filtered.length ? String(offset + limit) : null,
    total: filtered.length,
    scope,
    current: connection.db.databaseName,
    readOnly: true
  };
}

async function collections(query = {}, connection = mongoose.connection) {
  const { limit, offset } = page(query);
  const q = queryText(query.q);
  const { type = "all", sort = "asc" } = query;
  if (!["all", "collection", "view", "timeseries"].includes(type) || !["asc", "desc"].includes(sort)) {
    throw new AppError(400, "errors.validation");
  }
  const selected = query.database === undefined ? ready(connection) : validateDatabase(query.database);
  const { items, scope } = await available(connection);
  if (!items.some(item => item.name === selected)) throw new AppError(403, "errors.forbidden");

  const db = connection.getClient().db(selected);
  let entries;
  try {
    entries = (await db.listCollections({}, { nameOnly: true, maxTimeMS: COMMAND_MS }).toArray())
      .filter(
        ({ name }) => typeof name === "string" && !privateCollection(name) && name.toLocaleLowerCase().includes(q)
      )
      .map(item => ({ name: item.name, type: item.type || "collection" }))
      .filter(item => type === "all" || item.type === type)
      .sort((a, b) => {
        // Distinct Unicode names can collate equally. Keep page boundaries stable even then.
        const order = a.name.localeCompare(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
        return sort === "desc" ? -order : order;
      });
  } catch (error) {
    if (error?.code === 13) throw new AppError(403, "errors.forbidden");
    throw new AppError(503, "errors.service_unavailable");
  }

  const subset = entries.slice(offset, offset + limit);
  const rows = [];
  // Four bounded commands at a time, with permission failures represented as unavailable.
  for (let i = 0; i < subset.length; i += 4) {
    const batch = await Promise.all(
      subset.slice(i, i + 4).map(async ({ name, type }) => {
        let stats = null;
        if (type !== "view") {
          try {
            stats = await db.command({ collStats: name, maxTimeMS: COMMAND_MS });
          } catch (_error) {
            // Listing collections does not grant permission to read their statistics.
          }
        }
        return {
          name,
          type,
          documents: safeNumber(stats?.count),
          dataBytes: safeNumber(stats?.size),
          storageBytes: safeNumber(stats?.storageSize),
          indexBytes: safeNumber(stats?.totalIndexSize),
          indexes: safeNumber(stats?.nindexes),
          available: !!stats
        };
      })
    );
    rows.push(...batch);
  }

  let stats = null;
  if (offset === 0) {
    try {
      const result = await db.command({ dbStats: 1, scale: 1, maxTimeMS: COMMAND_MS });
      stats = {
        collections: safeNumber(result.collections),
        documents: safeNumber(result.objects),
        storageBytes: safeNumber(result.storageSize),
        dataBytes: safeNumber(result.dataSize)
      };
    } catch (_error) {
      // Metadata privilege may be restricted while collections are still readable.
    }
  }
  return {
    database: selected,
    scope,
    items: rows,
    total: entries.length,
    nextCursor: offset + limit < entries.length ? String(offset + limit) : null,
    stats,
    readOnly: true
  };
}

module.exports = { databases, collections, validateDatabase, page, available, privateCollection };
