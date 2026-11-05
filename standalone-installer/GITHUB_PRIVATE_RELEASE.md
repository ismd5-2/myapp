## Confirmed repository transfer — 2026-11-05

The owner confirmed the new canonical name `ismd5/myapp`; the private repository
ID remains `1414460988`. Current guard/permit/SLSA inputs require both. New app
images use `ghcr.io/ismd5/quangit-standalone`. The independently approved publisher
key stays on quangpro with the same DER pin. Existing source/artifact evidence
issued under `issha-1/myapp` remains historical and is not renamed or reused as
new-owner provenance. New releases retain exact-source CI and keyless identity
checks. Billing is resolved: [runtime41992221764](https://github.com/ismd5/myapp/actions/runs/41992221764)
executed successfully on PR324 HEAD66ecbf2f, including152 Node/336 Python tests,
real Nginx/SELinux compilation, build, app/database readiness and backup/restore.
Fast/Native41992231250 passed with1462/1462 Node tests and zero skips. PR324
merged as `c1cf44ebbe57a2ce1e62f484c53d4e911927bf1e`; mainCI41993235871 passed.

# GitHub setup for the private QuangIT installer repository

Verified against GitHub documentation on 2026-11-04. Keep `ismd5/myapp`
private on the owner's current plan. No repository visibility change, production
credential, publisher private key or paid GitHub feature is required by this lane.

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

## Confirmed enablement and real publication

On 2026-11-04, owner-enabled `QUANGIT_STANDALONE_RELEASE_ENABLED=true` passed
the actual workflow gate. [Release #41907619521](https://github.com/ismd5/myapp/actions/runs/41907619521)
succeeded on main `20a9f957d59ecfa48832069e4d280dcdb6a74029`, including the
external permit, real public Sigstore proofs, immutable OCI image and signed-ZIP
provenance. The integration still cannot read Variables administration (403);
a successful actual gate confirms enablement without exposing credentials.
Public channel activation and live installation acceptance remain separate.

## Configure the repository variable in the browser

1. Open [Settings → Secrets and variables → Actions → Variables](https://github.com/ismd5/myapp/settings/variables/actions).
2. Select **New repository variable**.
3. Name: `QUANGIT_STANDALONE_RELEASE_ENABLED`.
4. While the new workflow is under review, set Value to `false` and save.
5. After the signed-permit workflow is merged and its exact-source CI passes,
   edit this variable to `true` for the authorized release. Set it back to
   `false` whenever publication should be disabled.

This must be a **Repository variable**. An environment with the uppercase name
`QUANGIT_STANDALONE_RELEASE_ENABLED` is a different object and does not enable
the workflow. The old lowercase `quangit-standalone-release` environment is not
used by the signed-permit lane; configuring unavailable Required reviewers is
unnecessary.

Keep the existing working Actions settings. The release job declares only
`contents:read`, `packages:write` and `id-token:write`; other jobs do not inherit
registry-write permission. Its temporary `GITHUB_TOKEN` is provided by GitHub.
The publisher key remains on quangpro. No new personal token or private-key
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
checks payment status and the Actions usage/budget for the account owning
`ismd5/myapp`, and chooses the appropriate available budget. Keep the repo
private. The installer enable variable, paid environment-review features and
publisher/GitHub credentials do not resolve an account billing block.

After the owner resolves it, rerun acceptance on the **current PR HEAD**. If
another commit was pushed, use that commit's new run; the exact-head guard will
reject an obsolete run. Once runtime succeeds, mark the PR Ready and wait for
its required Fast/Native checks. Merge and main CI precede a newly permitted,
manual signed release. A zero-step failure or skipped job is never PASS.

## What must happen for each release

The operator first verifies the exact current main SHA and its CI. On quangpro,
`publication_permit.py --action prepare` creates an unsigned canonical statement
binding canonical repository `ismd5/myapp`, immutable repository ID `1414460988`,
that SHA, the approved immutable Node/MongoDB/Redis image references,
the selected distribution hostname, a nonce and a lifetime of at most two hours.
The external Ed25519 key signs these bytes locally. The envelope contains only
the statement, public key and signature. Preparing a statement is not approval;
the signature is required.

The authorized operator dispatches **QuangIT Standalone OCI Image Release** on
`main` with the exact SHA, `PUBLISH-STANDALONE-IMAGE:<SHA>`, the pinned images,
`distribution_host`, and the signed `publication_permit`. The allowed hosts are
`test.quangit.pro` and `lab.quangit.pro`; changing the host requires a matching
signed permit. Codex can prepare and submit these public inputs through the
existing Actions connection after the owner enables the variable.

Before any registry login or image push, the workflow verifies current main,
source cleanliness, exact inputs, the pinned Ed25519 signature and permit expiry.
It then proves its real GitHub-hosted/main/manual identity through Fulcio/Rekor.
If that preflight fails, image publication does not run. There is no unchecked
fallback or disabled transparency verification.

After the image build, both the immutable app manifest and exact installer ZIP
receive separate SLSA provenance bundles. Consumers verify the checksum-pinned
cosign binary, Fulcio certificate identity/issuer, repository, workflow SHA,
main ref, manual trigger, exact artifact digest and build-source checksums, with
transparency inclusion required. The external publisher independently seals
the final ZIP/receipt/proof hashes. A JSON receipt alone never authenticates
a build.

The workflow does not activate the download channel or install on a VPS. Actual
candidate installation, HTTPS, data persistence, backup/restore, application
rollback and the real OS/aaPanel matrix remain separate acceptance gates.

## Lab transport while quangit2 is maintained

The reviewed read-only distribution service can serve the same signed files and
digest-identical OCI blobs on quangpro at `lab.quangit.pro`. Existing app routes
continue to use the app backend. Only `/install.sh`, `/quangit-installer/`,
`/v2/` and `/v2/quangit-standalone/` use the distribution backend. No account,
upload, directory listing, registry tag/catalog or write API is added.

Once staged and accepted, the lab command is:

```bash
curl --fail --silent --show-error --proto '=https' \
  https://lab.quangit.pro/install.sh -o quangit-install.sh \
  && sudo bash quangit-install.sh --distribution-host lab.quangit.pro
```

The script verifies the exact client checksum before executing it. Selecting
the lab transport does not relax the publisher signature, provenance, readiness,
migrations, ownership or local confirmation gates. Before channel activation,
`--check` reports unavailable and makes no host-service changes; an operator's
exact signed candidate still requires prior private local lab authorization.

The original `test.quangit.pro` endpoint remains the default. End users need no
GitHub login or source checkout. Real installation still requires root, a valid
app domain and the normal local confirmation/first-admin prompts.

## Updater credentials after a repository transfer

The interactive GitHub connection, temporary Actions `GITHUB_TOKEN`, Git deploy
key and host updater API credential are separate identities. A transferred repo
keeps its ID, but a token restricted to the former resource owner can lose access
to the new private owner. A successful build or SSH deploy does not prove that
the host can read the exact release's CI.

If production reports `exact_release_ci_required` after main CI succeeded,
check the updater credential's access to `ismd5/myapp`. For a fine-grained token,
select resource owner **ismd5**, repository **myapp**, and Actions/Contents read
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
