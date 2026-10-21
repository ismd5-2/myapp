"use strict";

const crypto = require("node:crypto");
const { validateWorkflow } = require("./androidAutomationWorkflow");
const FORMAT = "android-automation-package";
const VERSION = 1;
function invalid() {
  const error = new Error("ANDROID_PACKAGE_INVALID");
  error.code = "ANDROID_PACKAGE_INVALID";
  throw error;
}
function exact(value, fields) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !fields.includes(key))
  )
    invalid();
}
function digest(workflow) {
  return crypto.createHash("sha256").update(JSON.stringify(workflow)).digest("hex");
}
function createPackage(workflow, metadata = {}) {
  exact(metadata, ["description", "tags"]);
  const normalized = validateWorkflow(workflow);
  if (
    metadata.description !== undefined &&
    (typeof metadata.description !== "string" || metadata.description.length > 500)
  )
    invalid();
  if (
    metadata.tags !== undefined &&
    (!Array.isArray(metadata.tags) ||
      metadata.tags.length > 10 ||
      metadata.tags.some(tag => typeof tag !== "string" || !/^[a-z0-9_-]{1,32}$/.test(tag)))
  )
    invalid();
  return {
    kind: FORMAT,
    version: VERSION,
    manifest: {
      id: normalized.id,
      title: normalized.title,
      description: metadata.description || "",
      tags: metadata.tags || [],
      digest: digest(normalized)
    },
    workflow: normalized
  };
}
function importPackage(value) {
  if (typeof value === "string") {
    if (Buffer.byteLength(value, "utf8") > 256 * 1024) invalid();
    try {
      value = JSON.parse(value);
    } catch {
      invalid();
    }
  }
  try {
    if (Buffer.byteLength(JSON.stringify(value)) > 256 * 1024) invalid();
  } catch {
    invalid();
  }
  exact(value, ["kind", "version", "manifest", "workflow"]);
  if (value.kind !== FORMAT || value.version !== VERSION) invalid();
  exact(value.manifest, ["id", "title", "description", "tags", "digest"]);
  if (typeof value.manifest.digest !== "string" || !/^[a-f0-9]{64}$/.test(value.manifest.digest)) invalid();
  const result = createPackage(value.workflow, {
    description: value.manifest.description,
    tags: value.manifest.tags
  });
  if (
    result.manifest.id !== value.manifest.id ||
    result.manifest.title !== value.manifest.title ||
    result.manifest.digest !== value.manifest.digest
  )
    invalid();
  return result;
}
module.exports = { createPackage, importPackage };
