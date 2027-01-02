# GitHub setup for the Standalone installer release

## GitHub distribution · 2026-12-25

Follow [the GitHub rollout](ONLINE_INSTALL.md#phát-hành-từ-main) for current
commands. Use `distribution_host=github` in the manual workflow and permit.
Keep the approved external signing key offline between releases. Never copy
it to Actions. Only a verified public repository and anonymously readable
GHCR package can publish the download channel. Private evidence stays private.

## Public and private repository support — 2026-12-02

Use the repository and numeric ID supplied by GitHub Actions. When preparing
a permit outside Actions, use the approved source's `GITHUB_REPOSITORY` and
`GITHUB_REPOSITORY_ID`. See [ISMD5](../docs/ISMD5_REPOSITORY.md).
The release job reads repository visibility from the GitHub API before
checking the permit and authenticating to GHCR. Both supported visibilities
require manual dispatch on current main, the exact SHA, publication enable,
the external signed permit and verification of both Sigstore attestations.

| Repository visibility | `evidence_transport` | Evidence |
| --- | --- | --- |
| Public | `actions` | Installer ZIP, image receipt, app manifest and both portable attestations. Download access follows repository read access. |
| Private | `actions` | The same five files plus the credentialless source snapshot and complete OCI archive, with their checksums. |
| Private | `private-draft-release` | All seven files in the digest-verified private draft asset. |

For public Actions evidence, the release operator checks out the reported Git
SHA from the canonical repository and obtains the full OCI graph from GHCR by
the receipt's immutable digest. Use `oci_mirror.py --image <pinned-app-ref>
--output <new-absolute-oci-directory> --archive <new-absolute-archive>`
with authenticated package read access if required. The operator verifies the
checkout, both proofs and every installed OCI blob before independently
sealing the candidate and staging the mirror. The public Actions upload leaves
out the full source snapshot and OCI archive.

New releases use `ghcr.io/<owner>/<repository>-standalone` in lowercase.
The publisher-authenticated statement binds the repository, ID and digest.
Keep the actual issuer and registry recorded for older releases. The approved
[Ed25519 key](ONLINE_INSTALL.md) changed on 2026-12-25. Historical signatures
cannot authorize releases with the new client. The 1.72.3 archive was removed.
Before activating a release with the current
issuer, roll out the reviewed bootstrap and client together so the bootstrap
checksum matches the client. The updated pair verifies public downloads
without a GitHub login. Staging and pointer activation remain separately approved.

Review existing evidence before switching repository visibility. GitHub
Actions artifact access follows repository read permissions.
[GitHub Actions artifact access](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)

## Historical repository transfer — 2026-11-11

The owner transferred the existing private repository to **isbase64/myapp**,
ID **1414460988**, and connected the GitHub App as `isbase64` (user ID341030988).
This is an ownership transfer, preserving Git/PR/release history; no replacement
repository or fork was created. Current CI, manual release permits, source and
new-image provenance bind the new name and unchanged repository ID. Future
images use `ghcr.io/isbase64/ismd5-standalone`; no new standalone image is
published by this migration.

The public signed b86/core1.72.3 installer, issuer `ismd5/myapp`, source/image
SHA/digest, publisher key/pin and served bootstrap/client remain unchanged.
Historical proofs are verified as their original issuer. GHCR namespaces do not
transfer with Git: the certified old regular application rollback image stays
under `ghcr.io/ismd5/myapp`, while future regular builds use `ghcr.io/isbase64/myapp`.

See [owner migration operations](../docs/GITHUB_OWNER_TRANSFER.md) for runner,
secrets, quota, package access and deployment checks. Repo Settings API access
can be unavailable to the GitHub App even with an admin repository role; never
share tokens or signing keys in chat. A new account does not guarantee Actions
capacity: require real job execution before declaring the lane available.

## Historical repository transfer — 2026-11-05

The owner confirmed the new canonical name `ismd5/myapp`; the private repository
ID remains `1414460988`. Current guard/permit/SLSA inputs require both. New app
images use `ghcr.io/ismd5/ismd5-standalone`. The independently approved publisher
key stays on quangpro with the same DER pin. Existing source/artifact evidence
issued under `issha-1/myapp` remains historical and is not renamed or reused as
new-owner provenance. New releases retain exact-source CI and keyless identity
checks. Billing is resolved: [runtime41992221764](https://github.com/ismd5/myapp/actions/runs/41992221764)
executed successfully on PR324 HEAD66ecbf2f, including152 Node/336 Python tests,
real Nginx/SELinux compilation, build, app/database readiness and backup/restore.
Fast/Native41992231250 passed with1462/1462 Node tests and zero skips. PR324
merged as `c1cf44ebbe57a2ce1e62f484c53d4e911927bf1e`; mainCI41993235871 passed.

## Historical private-repository setup

The original private release lane is still available. The current release
selects its evidence transport using the visibility returned by GitHub.

## Actions storage quota — 2026-11-10

If GitHub refuses Actions Artifact uploads, the manual standalone image release
can select `evidence_transport=private-draft-release`. This creates a draft in
the same private repository containing the seven-file evidence ZIP. The job
checks the canonical repository ID/private flag, current main SHA, run identity,
receipt checksums and the returned private draft asset digest. Each attempt has
its own draft; it never overwrites an asset, publishes the GitHub release or
activates the installer channel. The release job needs `contents: write` solely
to retain this private draft. Other workflows retain their existing permissions.

The operator downloads the asset through authenticated GitHub access and verifies
its API digest before the existing independent source/Sigstore/OCI/publisher
sealing process. Public clients still need no GitHub login. The external signing
key stays on the publisher host. All release approval, exact-source, readiness,
migration and measured installation gates remain required. The default `actions`
transport remains available; this option does not increase an account budget or
delete historical evidence.

## Why the previous environment instructions were insufficient

GitHub Free/Pro/Team support Required reviewers and GitHub artifact attestations
only for public repositories. Giving an integration administrative permissions
does not add these features to a private repository. See GitHub's
[environment protection availability](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
and [artifact attestation availability](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

The private release lane instead requires an independently pinned Ed25519
publication permit before registry login, then verifies keyless Sigstore
provenance. It remains manual, current-main-only and administratively gated.
Sigstore's public transparency log records repository/workflow identity,
source SHA and artifact digests. It does not publish the source repository or
the private GitHub Actions artifact. The distributable app image is a separate,
explicitly published product.

## Historical enablement and publication of 1.72.3 (retired)

Owner-enabled `ISMD5_STANDALONE_RELEASE_ENABLED=true` passed the actual
canonical-repository gate. [Release #42842399773](https://github.com/ismd5/myapp/actions/runs/42842399773)
succeeded on main `b86cf76334dcf05e128007b7035eeab832ebba88`, after exact-source
[main CI #42840640088](https://github.com/ismd5/myapp/actions/runs/42840640088) and
[quangpro #42840990106](https://github.com/ismd5/myapp/actions/runs/42840990106).
It used `private-draft-release` evidence transport, with private draft
`440534314` and digest-verified asset `731903335`. The enable variable, signed
permit, real public Sigstore proofs and all source gates passed. Independent
quangpro staging reverified the asset, source, both provenance bundles and OCI
graph. No private GitHub release was published, historical artifact deleted or
account budget changed.

An integration's Variables administration HTTP 403 does not invalidate this
historical enablement check. Verify current enablement on the selected repository.
See [the delivery record](REMAINING_ACCEPTANCE.md) for past acceptance results.

The signed app digest is
`sha256:340575df56d4cff0522c51116871f23dc1256ad6462fb549ba6fc670349eda23`.
Earlier `issha-1/myapp` releases retain their historical issuer; they are not
canonical-owner provenance. The separate canonical rollback baseline is
`c1cf44ebbe57a2ce1e62f484c53d4e911927bf1e`,
[release #41993611117](https://github.com/ismd5/myapp/actions/runs/41993611117).

## Configure the repository variable in the browser

1. Open **Settings → Secrets and variables → Actions → Variables**.
2. Select **New repository variable**.
3. Name: `ISMD5_STANDALONE_RELEASE_ENABLED`.
4. For an owner-authorized release of reviewed main with successful exact-source
   CI, set Value to `true` and save. Check the variable on the selected repository.
5. Set it to `false` whenever publication should be disabled. Enabling it alone
   does not dispatch a workflow or replace the short-lived signed permit.

This must be a **Repository variable**. An environment with the uppercase name
`ISMD5_STANDALONE_RELEASE_ENABLED` is a different object and does not enable
the workflow. The old lowercase `ismd5-standalone-release` environment is not
used by the signed-permit lane; configuring unavailable Required reviewers is
unnecessary.

Keep the existing working Actions settings. The release job declares
`contents:write` for private draft evidence retention,
`packages:write` and `id-token:write`; other jobs do not inherit registry-write
permission. The default Actions evidence transport remains available. Its
temporary `GITHUB_TOKEN` is provided by GitHub.
The publisher key remains on an independently controlled signing machine. No new personal token or private-key
secret needs to be sent to Codex or entered into this workflow.

If the connected integration returns HTTP 403 for Variables, the repository
owner can perform these browser steps directly. That API error is separate
from the plan restrictions above. Manual Actions dispatch is already available
to the configured integration.

## When an Actions job has no steps and reports Billing

If a run fails within seconds, has no assigned runner and no executed steps,
inspect its check-run annotation. GitHub may report that recent payments failed
or that the spending limit needs to be increased. This is an account Actions
availability gate; it is not a failing application test and does not establish
any CI acceptance.

The repository owner opens [Settings → Billing and licensing](https://github.com/settings/billing),
checks the usage and budget of the selected repository’s owner and chooses the appropriate budget. The installer enable variable, paid environment-review features and
publisher/GitHub credentials do not resolve an account billing block.

After the owner resolves it, rerun acceptance on the **current PR HEAD**. If
another commit was pushed, use that commit's new run; the exact-head guard will
reject an obsolete run. Once runtime succeeds, mark the PR Ready and wait for
its required Fast/Native checks. Merge and main CI precede a newly permitted,
manual signed release. A zero-step failure or skipped job is never PASS.

## Updater credentials after a repository transfer

The interactive GitHub connection, temporary Actions `GITHUB_TOKEN`, Git deploy
key and host updater API credential are separate identities. A transferred repo
keeps its ID, but a token restricted to the former resource owner can lose access
after the transfer. A successful build or SSH deploy does not prove that
the host can read the exact release's CI.

If production reports `exact_release_ci_required` after main CI succeeded,
check the updater credential's access to the selected repository. For a fine-grained token,
select the current owner and repository and grant Actions/Contents read
access for CI verification. Preserve additional permissions already authorized
for updater features; dispatch features separately require Actions write.
Update the credential through the owner's private host administration workflow
at `/www/server/app-update/github-token` (root-owned0600). Do not send its value
to chat, workflow inputs, command arguments or logs. No publisher-key change is
required.

The host-only `scripts/verify-release-ci.php <exact-main-SHA>` prints a bounded
verification result without the token. Once the real host check passes, rerun
the existing deployment pipeline for the current verified main. Keep its exact
CI gate; never replace it with a previous repository's cache or a manual PASS.

The earlier transfer-related `exact_release_ci_required` failure is historical:
the normal [c1cf deployment #41994985427](https://github.com/ismd5/myapp/actions/runs/41994985427)
and [6b4a deployment #42014633489](https://github.com/ismd5/myapp/actions/runs/42014633489)
subsequently passed. The measured `6c66c04` production attempt stopped at the
separate `fleet_rollout_incomplete` gate. Do not rotate a credential or bypass
Fleet admission merely because that different gate blocks rollout. Preserve
the owner's maintenance resources and report production separately from the
standalone lab acceptance.
