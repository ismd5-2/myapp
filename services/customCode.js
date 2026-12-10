const editorPolicy = require("./adminEditorPolicy");
/**
 * CSS/JS tuỳ chỉnh do admin nhập: định dạng bằng Prettier, giới hạn dung lượng
 * và ghi ra file tĩnh kèm số phiên bản để bust cache.
 */
const fs = require("fs/promises");
const path = require("path");
const { format: formatSource } = require("./studioFormat");
const config = require("./config");
const AppError = require("./appError");

const ROOT = path.join(__dirname, "..", "public", "custom");
const MAX_BYTES = 256 * 1024;
const FILES = Object.freeze({
  css: { name: "custom.css", parser: "css", initial: "/* Custom CSS - managed from Admin > Website */\n" },
  js: {
    name: "custom.js",
    parser: "babel",
    initial: '/* Custom JavaScript - managed from Admin > Website */\n"use strict";\n'
  }
});

function definition(type) {
  const item = FILES[String(type || "").toLowerCase()];
  if (!item) throw new AppError(400, "admin.custom_code_type_invalid");
  return item;
}

function filePath(type) {
  return path.join(ROOT, definition(type).name);
}

function validateSize(source) {
  if (Buffer.byteLength(source, "utf8") > editorPolicy.cap(MAX_BYTES)) {
    throw new AppError(400, "admin.custom_code_too_large");
  }
}

async function ensureFile(type) {
  const item = definition(type);
  await fs.mkdir(ROOT, { recursive: true });
  const target = path.join(ROOT, item.name);
  try {
    await fs.access(target);
  } catch {
    await fs.writeFile(target, item.initial, "utf8");
  }
  return target;
}

async function read(type) {
  const target = await ensureFile(type);
  return fs.readFile(target, "utf8");
}

async function format(type, source, { limit = true, checkOnly = false } = {}) {
  const item = definition(type);
  const input = String(source ?? "").replace(/\r\n?/g, "\n");
  if (limit) validateSize(input);
  try {
    return await formatSource(
      input,
      {
        parser: item.parser,
        tabWidth: 2,
        useTabs: false,
        semi: true,
        singleQuote: false,
        trailingComma: "es5",
        printWidth: 100
      },
      { checkOnly }
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    const appError = new AppError(400, "admin.custom_code_invalid");
    appError.cause = error;
    throw appError;
  }
}

async function save(type, source) {
  const target = await ensureFile(type);
  const formatted = await format(type, source);
  const temp = target + "." + require("crypto").randomUUID() + ".tmp";
  await fs.writeFile(temp, formatted, "utf8");
  try {
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true });
  }
  await config.set("custom_code_version", Date.now(), "number", "Custom CSS/JS cache version", true);
  return formatted;
}

async function getAll() {
  const [css, js] = await Promise.all([read("css"), read("js")]);
  return {
    css,
    js,
    version: Number(config.get("custom_code_version", 1)) || 1
  };
}

module.exports = { ROOT, MAX_BYTES, read, format, save, getAll };
