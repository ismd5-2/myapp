"use strict";

const Config = require("../models/Config");
const config = require("./config");
const AppError = require("./appError");

const key = "table_presentation";
const sizes = [10, 25, 50, 100];
const modes = ["page", "scroll"];
const presets = ["basic", "advanced"];
const defaults = { mode: "page", pageSize: 50, batchSize: 25, preset: "basic", userSize: true };
const definitions = {
  "admin.users": ["users", "users.read"],
  "admin.configs": ["website", "settings.read"],
  "admin.config-history": ["website", "settings.read"],
  "admin.jobs": ["operations", "jobs.read"],
  "admin.events": ["operations", "jobs.read"],
  "admin.audit": ["operations", "audit.read"],
  "admin.incidents": ["operations", "incidents.read"]
};
const tables = Object.fromEntries(Object.entries(definitions).map(([id, [section]]) => [id, section]));
const sections = [...new Set(Object.values(tables))];
const fields = { mode: modes, pageSize: sizes, batchSize: sizes, preset: presets, userSize: [false, true] };
const empty = () => ({ global: {}, sections: {}, tables: {} });
const invalid = () => new AppError(400, "errors.validation");
const conflict = () => new AppError(409, "table_presentation.conflict");

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function settings(value) {
  if (!object(value)) throw invalid();
  return Object.fromEntries(
    Object.entries(value).map(([field, selection]) => {
      if (!Object.hasOwn(fields, field) || !fields[field].includes(selection)) throw invalid();
      return [field, selection];
    })
  );
}

function overrides(value, keys) {
  if (!object(value)) throw invalid();
  return Object.fromEntries(
    Object.entries(value).map(([name, selection]) => {
      if (!keys.includes(name)) throw invalid();
      return [name, settings(selection)];
    })
  );
}

function normalize(value) {
  if (!object(value) || Object.keys(value).some(field => !Object.hasOwn(empty(), field))) throw invalid();
  return {
    global: settings(value.global ?? {}),
    sections: overrides(value.sections ?? {}, sections),
    tables: overrides(value.tables ?? {}, Object.keys(tables))
  };
}

function present(row) {
  let value = empty();
  try {
    value = normalize(row?.value ?? value);
  } catch {
    // A manually edited config falls back to safe defaults.
  }
  return { value, revision: row?.revision ?? 0 };
}

async function get(session = null) {
  return present(await Config.findOne({ key }).select("value revision -_id").session(session).lean());
}

async function update(input, { session = null, afterCommit } = {}) {
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw invalid();
  const value = normalize(input.value);
  const before = await get(session);
  if (before.revision !== input.revision) throw conflict();
  let row;
  try {
    row = await Config.findOneAndUpdate(
      { key, revision: before.revision },
      {
        $set: { value, type: "object", public: false, description: "DataTables display settings" },
        $inc: { revision: 1 }
      },
      { new: true, upsert: before.revision === 0, runValidators: true, session }
    ).lean();
  } catch (error) {
    if (error?.code === 11000) throw conflict();
    throw error;
  }
  if (!row) throw conflict();
  if (afterCommit) afterCommit(() => config.refresh());
  else await config.refresh();
  return { before, after: present(row) };
}

function resolve(value, table) {
  if (!Object.hasOwn(tables, table)) throw invalid();
  return { ...defaults, ...value.global, ...value.sections[tables[table]], ...value.tables[table], sizes };
}

function grant(table) {
  if (typeof table !== "string" || !Object.hasOwn(definitions, table)) throw invalid();
  return definitions[table][1];
}

module.exports = { get, update, resolve, normalize, grant, defaults, modes, presets, sizes, sections, tables };
