"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os");
test(
  "CKEditor self-hosted artifacts remain valid after rebuilding into an existing output directory",
  { skip: process.env.STUDIO_VENDOR_ACCEPTANCE !== "1", timeout: 120000 },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "app-studio-vendor-"));
    const previous = process.env.STUDIO_VENDOR_ROOT;
    process.env.STUDIO_VENDOR_ROOT = directory;
    const vendor = require("../../services/studioEditorVendor"),
      { build } = require("../../scripts/build-studio-editor");
    try {
      await build(directory);
      assert.equal(await vendor.valid(), true);
      await build(directory);
      assert.equal(await vendor.valid(), true, "a receipt cannot hash an earlier copy of itself");
      const receipt = JSON.parse(await fs.readFile(path.join(directory, "build.json")));
      assert.equal(Object.hasOwn(receipt.hashes, "build.json"), false);
      await fs.appendFile(path.join(directory, "ckeditor.js"), "\n/* modified fixture */");
      assert.equal(await vendor.valid(), false, "modified browser assets must fail integrity validation");
    } finally {
      if (previous === undefined) delete process.env.STUDIO_VENDOR_ROOT;
      else process.env.STUDIO_VENDOR_ROOT = previous;
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
);
