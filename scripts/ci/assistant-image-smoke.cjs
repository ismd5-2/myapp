"use strict";
const assert = require("node:assert/strict");
const builtin = require("../../services/adminAssistantBuiltin");
const identity = require("../../services/releaseIdentity");

async function main() {
  const sha = process.argv[2];
  assert.match(sha || "", /^[a-f0-9]{40}$/);
  assert.equal(identity.current().releaseSha, sha);
  const entries = await builtin.index();
  for (const document of builtin.docs) {
    const chunks = entries.filter(entry => entry.file === document.file);
    assert.ok(chunks.length > 0, "packaged assistant runbook missing: " + document.file);
    assert.ok(chunks.every(chunk => /^[a-f0-9]{64}$/.test(chunk.sourceHash)));
  }
  const results = await builtin.search("endpoint API model");
  assert.ok(results.some(result => result.id === "assistant"));
  assert.ok(results.every(result => result.releaseSha === sha));
  process.stdout.write(
    JSON.stringify({
      mode: "builtin",
      documents: builtin.docs.length,
      chunks: entries.length,
      sourcedSearch: true,
      releaseSha: sha
    }) + "\n"
  );
}

main().then(
  () => process.exit(0),
  error => {
    process.stderr.write("Assistant image smoke failed: " + String(error.message) + "\n");
    process.exit(1);
  }
);
