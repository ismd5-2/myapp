# ISMD5 Standalone — Phase 11 local release publisher (review-only)

**Status: implemented and tested with isolated fixtures. No release has been uploaded or published.** This workflow ties together the exact Git source SHA, ZIP payload, separately GHCR-attested app image receipt, the upstream MongoDB/Redis digest *references*, a human-controlled Ed25519 signature and independently distributed public-key fingerprint. It is entirely separate from the production `deploy.sh`, Fleet and Load Balance.

**Security boundary:** The Phase 10 image receipt is a JSON assertion and can be fabricated. Phase 11 `--prepare` checks its structure and source checksums but **does not trust the JSON as cryptographic attestation**. `--verify --require-oci` separately runs `gh attestation verify` on the pinned GHCR app image, checking repository, signing workflow, source commit and `refs/heads/main`. Even with both a signature and valid app attestation, **MongoDB/Redis upstream provenance, runtime, HTTPS, aaPanel and backup/restore remain unverified**. The result *always* declares `readyForPublicRelease=false`, `productionCertified=false` and `published=false`.

## 1. Inputs — all separately approved

A clean, exact Git checkout of the [verified release source](../docs/ISMD5_REPOSITORY.md); a ZIP produced by `standalone-installer/package.py` containing exactly the approved release commit and all three immutable OCI references; and the **actual** `image-receipt.json` from the protected Phase 10 OCI workflow run. The OCI receipt must refer to the same app digest, MongoDB/Redis references, and current checksums of `standalone-installer/Dockerfile.release`, `Dockerfile`, `.dockerignore`, `package.json` and `package-lock.json`. The app digest must reside at `ghcr.io/issha-1/ismd5-standalone@sha256:...`; MongoDB/Redis must use their official Docker Hub repository names.

The archived ZIP checksum and image digest references are not proof that a registry currently serves those exact images or that they came from the claimed source. The verifier must use real GitHub attestation and future upstream-image checks before public release can be authorized. **Do not substitute synthetic digests in a real release.**

## 2. Prepare a private, unsigned publication candidate

```bash
python3 standalone-installer/release_publisher.py --prepare \
  --source-root /home/release/ismd5-clean-git \
  --commit 'FULL_40_CHARACTER_MAIN_COMMIT' \
  --bundle /home/release/ismd5-release.zip \
  --image-receipt /home/release/image-receipt.json \
  --output /home/release/ismd5-publisher-candidate
```

The output is a new, private directory containing `release.zip`, `image-receipt.json`, a canonical `statement.json` (schema v2, explicitly binding `standalone-installer/Dockerfile.release`) and `SHA256SUMS`. The statement is **unsigned** and not trusted at this point. The candidate must be produced only from real, approved artifacts and exact source commit. No host service, package manager, Docker engine or registry is touched.

## 3. External signature by an approved publisher

Sign the **exact bytes** of `statement.json` on a separately controlled signing host / HSM. The following command is illustrative only; **do not check the private key into Git or run it on production VPS**:

```bash
openssl pkeyutl -sign \
  -inkey /secure/approved-ed25519-private.pem -rawin \
  -in /home/release/ismd5-publisher-candidate/statement.json \
  -out /home/release/publisher.sig

openssl pkey -in /secure/approved-ed25519-private.pem -pubout \
  -out /home/release/publisher-public.pem
openssl pkey -pubin -in /home/release/publisher-public.pem -outform DER | sha256sum
```

Approve the public key's canonical **DER SPKI SHA-256** through a separate trusted channel. Never trust a public-key fingerprint obtained solely from the candidate ZIP.

## 4. Seal the local candidate (not upload)

```bash
python3 standalone-installer/release_publisher.py --seal \
  --source-root /home/release/ismd5-clean-git \
  --commit 'FULL_40_CHARACTER_MAIN_COMMIT' \
  --candidate /home/release/ismd5-publisher-candidate \
  --signature /home/release/publisher.sig \
  --public-key /home/release/publisher-public.pem \
  --trusted-key-sha256 'INDEPENDENT_ED25519_DER_SHA256' \
  --output /home/release/ismd5-sealed-not-published
```

The sealed directory includes the full ZIP, receipt, canonical signed v2 statement, signature, public key, a `seal-report.json` explicitly indicating no publication, and SHA256SUMS covering every other file. All copies are checked and the Ed25519 signature is **reverified** before the directory is atomically published with no overwrite. No network access is needed to seal a *candidate*.

## 5. Independent verification; optionally recheck live OCI

```bash
python3 standalone-installer/release_publisher.py --verify \
  --source-root /home/release/ismd5-clean-git \
  --commit 'FULL_40_CHARACTER_MAIN_COMMIT' \
  --sealed /home/release/ismd5-sealed-not-published \
  --trusted-key-sha256 'INDEPENDENT_ED25519_DER_SHA256'

# For live GitHub/Sigstore OCI attestation re-verification, with trusted gh CLI
# and GitHub access correctly configured; this fails closed if missing/invalid:
python3 standalone-installer/release_publisher.py --verify --require-oci \
  --source-root /home/release/ismd5-clean-git \
  --commit 'FULL_40_CHARACTER_MAIN_COMMIT' \
  --sealed /home/release/ismd5-sealed-not-published \
  --trusted-key-sha256 'INDEPENDENT_ED25519_DER_SHA256'
```

Successful offline verification authenticates ZIP bytes, manifest, source checksums and publisher signature, **not current registry attestation**. `--require-oci` only adds verification of the **application image's** GHCR attestation; upstream MongoDB/Redis provenance remains a separate acceptance gate. No automatic GitHub Release publication or public installer URL is present: the CLI has **no `--publish` or `--apply` modes**.

## Failure/rollback properties

- No overwrites and no release deletion. Output must be new under an existing private parent; publishing uses Linux `renameat2(RENAME_NOREPLACE)`.
- Reject unknown ZIP entries, manifest mismatches, wrong source origin/HEAD, dirty checkout, moved OCI digests, swapped receipts, changed signing key or signature, and extra/removed sealed files.
- Never trust a JSON field named `attestationVerified` by itself. External signed OCI evidence is checked separately if `--require-oci` is requested.
- Keep publisher private key outside all output folders and repositories. No secret is included in the resulting package.
- This feature does not modify production VPS1/VPS2, deleted VPS3, aaPanel, Nginx, Fleet/Load Balance, MongoDB/Redis, GitHub Releases or GHCR.

## Tests and outstanding gates

The complete-install session extends v2 receipts with `appManifestSha256`,
`attestationBundleSha256` and `installerAttestationBundleSha256`. All three are
required together and included in the canonical signed statement, folder
inventory and SHA256SUMS. The public client cryptographically verifies GitHub
provenance for both the exact manifest bytes and ZIP before importing payload
code, using a temporary checksum-pinned verifier without source-repository auth.
Legacy operator receipts without these fields retain their original behavior.
The protected release lane also exports the exact validated OCI content graph
and a shallow credentialless exact-source snapshot for the publisher; their
archive checksums are bound through the image-receipt hash. They are private
workflow artifacts, not arbitrary public installer files. See
[ONLINE_INSTALL.md](ONLINE_INSTALL.md) for the read-only mirror and actual gates.

```bash
python3 -m unittest discover -s standalone-installer/tests -p test_release_publisher.py
node --test test/unit/standalonePublisher.test.js
```

Fixtures use isolated local Git repositories, synthetic immutable OCI references, a tiny verified ZIP, real ephemeral OpenSSL Ed25519 key pairs and mocked `gh` output; they make **no network requests** and are not proof of GHCR provenance. Before any release URL is published: complete the actual protected Phase 10 build+attestation; verify MongoDB/Redis image provenance and digest from the registries; approve the publisher signing key and release; verify the resulting ZIP against an independently published checksum and public-key pin; test clean Ubuntu/Debian/AlmaLinux + aaPanel/Nginx/HTTPS, Mongo/Redis readiness and backup/restore on a newly authorized disposable VPS. **PR #310 must remain Draft** since merging to main can trigger production deployment.

## Phase 12 signed release registry review

publication_audit.py adds read-only offline signature integrity and optional online GHCR app attestation plus remote app/Mongo/Redis digest/architecture checks. This does not prove upstream Mongo/Redis provenance or authorize publication; outputs remain blocked. See PUBLICATION_AUDIT.md.
