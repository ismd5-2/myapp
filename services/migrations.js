const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const CoreMigration = require("../models/CoreMigration");
const AppError = require("./appError");

const DIR = path.join(__dirname, "..", "migrations");
let busy = false;

function checksum(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function discover() {
  if (!fs.existsSync(DIR)) return [];
  return fs
    .readdirSync(DIR)
    .filter(file => /^\d{8}[_-].+\.js$/.test(file))
    .sort()
    .map(file => {
      const full = path.join(DIR, file);
      const content = fs.readFileSync(full, "utf8");
      delete require.cache[require.resolve(full)];
      const migration = require(full);
      const id = String(migration.id || file.replace(/\.js$/, ""));
      if (id !== file.replace(/\.js$/, "") || typeof migration.up !== "function")
        throw new Error("Invalid migration: " + file);
      return {
        id,
        description: String(migration.description || ""),
        checksum: checksum(content),
        up: migration.up,
        down: typeof migration.down === "function" ? migration.down : null
      };
    });
}

async function list() {
  const files = discover();
  const applied = new Map((await CoreMigration.find({}).lean()).map(item => [item.migrationId, item]));
  return files.map(file => {
    const record = applied.get(file.id);
    return {
      id: file.id,
      description: file.description,
      checksum: file.checksum,
      status: record?.status || "pending",
      drift: Boolean(record?.checksum && record.checksum !== file.checksum),
      executionMs: record?.executionMs || 0,
      appliedAt: record?.appliedAt || null,
      error: record?.error || ""
    };
  });
}

async function applyOne(id) {
  if (busy) throw new AppError(409, "errors.validation");
  const migration = discover().find(item => item.id === id);
  if (!migration) throw new AppError(404, "errors.not_found");
  const current = await CoreMigration.findOne({ migrationId: id }).lean();
  if (current?.status === "applied") {
    if (current.checksum !== migration.checksum) throw new AppError(409, "errors.validation");
    return current;
  }

  busy = true;
  const started = Date.now();
  try {
    const mongoose = require("mongoose");
    await migration.up({ mongoose, db: mongoose.connection.db });
    const record = await CoreMigration.findOneAndUpdate(
      { migrationId: id },
      {
        $set: {
          description: migration.description,
          checksum: migration.checksum,
          status: "applied",
          executionMs: Date.now() - started,
          error: "",
          appliedAt: new Date()
        }
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    require("./eventBus")
      .emit("migration.applied", { id }, { source: "migrations" })
      .catch(() => {});
    return record.toObject();
  } catch (error) {
    await CoreMigration.findOneAndUpdate(
      { migrationId: id },
      {
        $set: {
          description: migration.description,
          checksum: migration.checksum,
          status: "failed",
          executionMs: Date.now() - started,
          error: String(error?.message || error).slice(0, 3000),
          appliedAt: null
        }
      },
      { upsert: true, setDefaultsOnInsert: true }
    ).catch(() => {});
    throw error;
  } finally {
    busy = false;
  }
}

async function applyPending() {
  const state = await list();
  const pending = state.filter(item => item.status !== "applied");
  const results = [];
  for (const item of pending) results.push(await applyOne(item.id));
  return results;
}

async function rollbackLast() {
  if (busy) throw new AppError(409, "errors.validation");
  const state = await CoreMigration.findOne({ status: "applied" }).sort({ appliedAt: -1 }).lean();
  if (!state) throw new AppError(404, "errors.not_found");
  const migration = discover().find(item => item.id === state.migrationId);
  if (!migration?.down) throw new AppError(409, "errors.validation");
  if (migration.checksum !== state.checksum) throw new AppError(409, "errors.validation");

  busy = true;
  try {
    const mongoose = require("mongoose");
    await migration.down({ mongoose, db: mongoose.connection.db });
    await CoreMigration.deleteOne({ migrationId: migration.id });
    require("./eventBus")
      .emit("migration.rolled_back", { id: migration.id }, { source: "migrations" })
      .catch(() => {});
    return { id: migration.id };
  } finally {
    busy = false;
  }
}

async function init({ autoApply = true } = {}) {
  if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
  if (autoApply) await applyPending();
}

module.exports = { init, discover, list, applyOne, applyPending, rollbackLast };
