'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/standalone-image-preview.yml'), 'utf8');

test('Standalone image preview triggers only PR build, never release/deploy', () => {
  assert.match(workflow, /^on:\n  pull_request:/m);
  for (const trigger of ['push', 'workflow_dispatch', 'workflow_run', 'schedule']) {
    assert.doesNotMatch(workflow, new RegExp(`^  ${trigger}:`, 'm'));
  }
  assert.match(workflow, /^permissions:\n  contents: read\n/m);
  assert.doesNotMatch(workflow, /packages:\s*write|id-token:\s*write|attestations:\s*write|secrets\.|GH_TOKEN|docker\/login-action|appleboy\/ssh-action/);
  assert.match(workflow, /push: false/);
  assert.match(workflow, /load: false/);
  assert.match(workflow, /provenance: false/);
});

test('Preview is restricted to the exact Draft PR identity and source SHA', () => {
  assert.match(workflow, /github\.event\.pull_request\.number == 310/);
  assert.match(workflow, /github\.event\.pull_request\.draft == true/);
  assert.match(workflow, /github\.event\.pull_request\.head\.repo\.full_name == 'issha-1\/myapp'/);
  assert.match(workflow, /github\.event\.pull_request\.head\.ref == 'feat\/standalone-installer-core-dryrun'/);
  assert.match(workflow, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /test "\$\(git rev-parse HEAD\)" = "\$SOURCE_SHA"/);
});

test('Preview uses digest-pinned official Node image and exact standalone Dockerfile', () => {
  assert.match(workflow, /BASE_IMAGE: docker\.io\/library\/node:22-alpine@sha256:[a-f0-9]{64}/);
  assert.match(workflow, /file: standalone-installer\/Dockerfile\.release/);
  assert.match(workflow, /RELEASE_SHA=\$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(workflow, /no-cache: true/);
  assert.match(workflow, /platforms: linux\/amd64/);
});
