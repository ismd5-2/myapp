# ISMD5 Standalone Phase 9 — signed release evidence (preview)

**Scope:** Prepare an immutable, signable evidence statement for a prospective standalone release, then independently verify a real **Ed25519** publisher signature. This is **not** a Docker image build, GitHub Release publication, OCI registry verification, install, or deploy workflow. There is no public installer URL or approved production artifact yet.

## Evidence contract

`release_candidate.py` binds these inputs into canonical UTF-8 JSON (sorted keys, compact separators, final newline):

- Exact `OWNER/REPO` Git origin, clean checkout root and 40-character `HEAD` commit.
- The checkout's SHA-256 for `Dockerfile` and `package-lock.json`.
- The full release ZIP SHA-256, ZIP `manifest.json` SHA-256, and all payload file hashes and sizes.
- Immutable OCI digest references for **all three** services: application, MongoDB and Redis. Mutable tags, partial image sets, offline TARs and modified ZIP payloads are refused.
- Explicit `false` values for CI image build provenance, registry availability, runtime test and production certification.

The output is a **candidate assertion** until a publisher signs the exact `statement.json` bytes. Even after verification, the statement does **not** cryptographically prove that an OCI registry image was built from the claimed Git commit. That later requires independent trusted CI/SLSA-style build provenance, registry digest resolution, SBOM/security review and real runtime acceptance. Never treat the verified statement as an authorization to deploy.

## 1. Prepare an unsigned candidate

Start with a **clean, exact-commit checkout** of the verified repository (`GITHUB_REPOSITORY` in Actions), an independently checked release ZIP built using `standalone-installer/package.py`, and **three actual digest references** for an eventual release (no made-up digests). Do not use this procedure on VPS 1, VPS 2 or the deleted VPS 3.

```bash
python3 standalone-installer/release_candidate.py \
  --repository "$GITHUB_REPOSITORY" \
  --commit 'FULL_40_CHARACTER_GIT_SHA' \
  --source-root /home/operator/ismd5-clean-checkout \
  --bundle /home/operator/verified-standalone.zip \
  --prepare \
  --output /home/operator/ismd5-evidence-candidate
```

`--output` must be a new directory under an existing private parent. No file is overwritten; publication uses Linux `renameat2(RENAME_NOREPLACE)`. The output contains owner-private `statement.json` and `receipt.json`; receipt reports `readyToDeploy=false` and `signaturePresent=false`. It does not sign, publish, build, pull images or contact any server.

## 2. Sign outside the installer and distribute trust out-of-band

Release maintainers must use a separately controlled, audited publisher signing key, ideally in a secure signer/HSM. The following **local OpenSSL example is illustrative only** and must not be used as an operational key-generation policy:

```bash
# ONLY on an isolated signer, using an approved Ed25519 private signing key:
openssl pkeyutl -sign -inkey /secure/publisher-ed25519-private.pem -rawin \
  -in /home/operator/ismd5-evidence-candidate/statement.json \
  -out /home/operator/statement.sig

# Export only the corresponding PUBLIC key (the private key must remain private).
openssl pkey -in /secure/publisher-ed25519-private.pem -pubout \
  -out /home/operator/publisher-ed25519-public.pem

# Independently publish/pin the SHA-256 of this key's canonical DER SubjectPublicKeyInfo.
openssl pkey -pubin -in /home/operator/publisher-ed25519-public.pem -outform DER \
  | sha256sum
```

The public-key digest must be independently approved. **Do not** obtain both the statement and the trust pin from the same untrusted ZIP/download location and call it verification. The tool accepts only Ed25519 SPKI and exact 64-byte signatures. It rejects extra/malformed key types, altered evidence and mismatched independent public-key pins.

## 3. Verify a signed statement (still no deploy)

```bash
python3 standalone-installer/release_candidate.py \
  --repository "$GITHUB_REPOSITORY" \
  --commit 'FULL_40_CHARACTER_GIT_SHA' \
  --source-root /home/operator/ismd5-clean-checkout \
  --bundle /home/operator/verified-standalone.zip \
  --verify \
  --statement /home/operator/ismd5-evidence-candidate/statement.json \
  --signature /home/operator/statement.sig \
  --public-key /home/operator/publisher-ed25519-public.pem \
  --trusted-key-sha256 'INDEPENDENT_ED25519_PUBLIC_KEY_DER_SHA256' \
  --json
```

Successful verification reports `publisherSignatureVerified=true`, `trustedPublisherKeyMatched=true`, but **`ciImageBuildProvenanceVerified=false`, `registryAvailabilityVerified=false`, `readyToDeploy=false` and `productionCertified=false`**. No host service, production data, Docker registry, Nginx, aaPanel or VPS Fleet is touched.

## Real release gates still outstanding

1. Define a dedicated, protected release runner and approval model separate from production `deploy.sh` / VPS Fleet. Never add a `push main` or draft-PR trigger that automatically publishes/install images.
2. Build the **real** application image from the approved exact commit with pinned base image, and record verifiable builder provenance. Build MongoDB/Redis image locks from independently verified official image digests.
3. Verify OCI signatures/attestations and resolve digests on the actual chosen registry, then generate and sign the publication statement by an authorized publisher. Publish immutable ZIP and independent checksums (currently **not done**).
4. In a newly authorized disposable VPS (VPS 3 is **deleted**), run cold Docker/Mongo/Redis integration, SELinux enforcing, aaPanel/Nginx, TLS, backup/restore and rollback drills. Preserve VPS 1 and VPS 2 production.
5. Keep [PR #310](https://github.com/issha-1/myapp/pull/310) **Draft**; do not merge, enable auto-merge, or trigger production workflows before independent acceptance.

## Isolated test command

```bash
python3 -m unittest discover -s standalone-installer/tests -p test_release_candidate.py
node --test test/unit/standaloneReleaseCandidate.test.js
```

Fixtures use a local Git checkout, ZIP and real ephemeral OpenSSL Ed25519 keys. They do **not** exercise Docker, GitHub Actions, any registry or any VPS.

## Phase 10: distinct build-image provenance gate (not a signed release)

The new [OCI_RELEASE.md](OCI_RELEASE.md) introduces a strictly manually approved main-only GHCR image build and GitHub attestation verifier. It adds an independently pinned `Dockerfile.release` and source-checksum receipt separate from the older `Dockerfile` used in this Phase 9 signed-evidence preview. **The Phase 9 statement currently binds the original `Dockerfile`, not the new standalone release Dockerfile**, and is therefore insufficient as final release approval by itself. Before claiming final signed release provenance, update Phase 9 evidence to bind `standalone-installer/Dockerfile.release`, reverify image and upstream dependencies and obtain the separately authorized publisher signature. No publication/production run occurred.

## Phase 11 signing bridge

The separate [PUBLISHER.md](PUBLISHER.md) implements the previously missing bridge from Phase 10's GHCR application-image receipt to a **new canonical v2 release publisher statement** that includes `standalone-installer/Dockerfile.release` and the Phase 10 complete source checksums. It stages `release.zip`, the OCI receipt, signature/public-key and checksums with no overwrite, and re-verifies Ed25519 signing plus optional live app OCI attestation. This does **not** alter the older v1 Phase 9 statement's semantics. It does not constitute release publication, CI image provenance verification for Mongo/Redis, installer apply approval or a public URL. No private signer is included in repository outputs.
