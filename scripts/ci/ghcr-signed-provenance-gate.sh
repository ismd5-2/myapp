#!/usr/bin/env bash
# Verify cryptographically signed GitHub provenance for a pinned OCI image.
# No deployment, image pulls, Docker mutation, SSH or secret printing.
# Intended for a future approved GitHub-hosted read-only release gate.
set -Eeuo pipefail
set +x
die(){ echo "BLOCKED: signed GHCR provenance not verified: $1" >&2; exit 2; }
if [[ -n "${TARGET_SHA:-}" || -n "${IMAGE_DIGEST:-}" ]]; then
  test -n "${TARGET_SHA:-}" && test -n "${IMAGE_DIGEST:-}" ||
    die "both exact CI release SHA and OCI index digest must be provided"
  sha="$TARGET_SHA"
  digest="$IMAGE_DIGEST"
else
  # Legacy read-only audit for the already-published 6a204aa release.
  sha=6a204aa0a300935c694afb286788cbf0982087e5
  digest=sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9
fi
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] ||
  die "invalid exact SHA or OCI manifest digest"
ref="oci://ghcr.io/ismd5/myapp@$digest"
workflow=github.com/ismd5/myapp/.github/workflows/portable-build-ghcr.yml
test "${GITHUB_ACTIONS:-}" = true || die "GitHub Actions required"
test "${RUNNER_ENVIRONMENT:-}" = github-hosted || die "untrusted runner"
test "${GITHUB_REPOSITORY:-}" = ismd5/myapp || die "unexpected repository"
command -v gh >/dev/null || die "GitHub CLI missing"
command -v jq >/dev/null || die "JSON validation unavailable"
test -n "${RUNNER_TEMP:-}" || die "private temporary storage unavailable"

proof="$RUNNER_TEMP/ghcr-signed-provenance-verified.json"
test ! -e "$proof" || die "refusing to overwrite attestation evidence"
umask 077
# This invocation enforces GitHub/Sigstore signature, the main source ref,
# the exact source SHA, the expected signer workflow, and the approved issuer.
# gh may return nonzero because no signed attestation exists: fail closed.
gh attestation verify "$ref" \
  --repo ismd5/myapp \
  --source-ref refs/heads/main \
  --source-digest "$sha" \
  --signer-workflow "$workflow" \
  --cert-oidc-issuer https://token.actions.githubusercontent.com \
  --deny-self-hosted-runners \
  --format json > "$proof" || die "signature or trusted provenance not present/valid"

jq -e --arg digest "${digest#sha256:}" --arg repo https://github.com/ismd5/myapp '
  type=="array" and length>0 and
  all(.[];
    (.verificationResult.statement.subject|type=="array") and
    any(.verificationResult.statement.subject[]; .digest.sha256 == $digest) and
    .verificationResult.statement.predicateType == "https://slsa.dev/provenance/v1"
  )
' "$proof" >/dev/null || die "attested subject or SLSA predicate mismatch"

echo "PASS: cryptographically signed source/workflow/subject provenance verified"
echo "GHCR_SIGNED_PROVENANCE_ATTESTATION_PASS"
