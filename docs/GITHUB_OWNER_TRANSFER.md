# Private repository ownership transfer — 2026-11-11

The owner transferred **ismd5/myapp → isbase64/myapp**, retaining private visibility
and repository ID **1414460988**. The connected account is `isbase64`, user
ID341030988. Main before migration is `6020875e6ad8d50bbc88b88cd4b4cf74fc23b722`.
This transfers the existing project, Git history, PRs and releases; it does not
create a fork or a replacement repository. Earlier documents and signed evidence
retain their historical names and results.

## Identity and current delivery

Current CI admission, eligible PR author/manual actor, authenticated evidence,
source image labels and future standalone permits bind `isbase64/myapp` and the
same immutable repository ID. The live CI callback and Admin run links use the
new owner. Host helpers normalize only the explicitly supported old configuration
aliases `issha-1/myapp` and `ismd5/myapp`; unrelated repositories remain distinct.

The existing signed standalone release is **b86/core1.72.3**, commit
`b86cf76334dcf05e128007b7035eeab832ebba88`, app digest
`sha256:340575df56d4cff0522c51116871f23dc1256ad6462fb549ba6fc670349eda23`.
Its issuer remains `ismd5/myapp`; no artifact, signature, source/image label,
public client, bootstrap or publisher key/pin is rewritten. A new source client
can validate both named issuers, choosing the exact signer/image namespace from
the already publisher-authenticated statement and checking both cryptographic
proofs, repository ID, source SHA, checksums and transparency. A legacy proof
cannot authorize publication under the new owner. Original pinned backup
manifests remain auditable without changing their recorded repository identity.

The public command remains:

```bash
curl -fsS https://lab.quangit.pro/install.sh -o install.sh && bash install.sh --distribution-host lab.quangit.pro
```

End users need no GitHub login/source checkout or terminal admin credentials.
First-user creation uses the existing HTTPS `/setup`. Repeating a failed owned
installation uses its original hostname and retains accounts, secrets and volumes.
Native lab remains on its original 6c66 release with two users/nine volumes;
Phase16's three database volumes and all private signing/host keys are preserved.

## Runner, package and quota checks

- Existing runner registrations are repository-ID bound. Keep their accounts,
  labels and role isolation: `quangit-runner` cannot access Docker/deploy keys;
  `quangit-builder` is the separate Docker-privileged builder. Their old systemd
  service names and saved GitHub URL are historical identifiers, not grounds to
  delete or re-register working runners. Require actual successful scheduling.
- GitHub repository secrets/variables travel with the repository, but owner-level
  package/token access and Actions budgets may differ. The current GitHub App
  returns 403 for listing repository secrets/variables/runners; inspect only safe
  metadata or real workflow results. Never print secret values, replace signing
  keys, broaden verifier permissions or move required hosted proof jobs to a
  self-hosted runner to evade quota.
- Check [Actions settings](https://github.com/isbase64/myapp/settings/actions),
  [repository variables](https://github.com/isbase64/myapp/settings/variables/actions),
  [secrets](https://github.com/isbase64/myapp/settings/secrets/actions) and the new
  owner's Billing/Actions budget if a real job reports a configuration blocker.
  Preserve `QUANGIT_STANDALONE_RELEASE_ENABLED=true` and existing reviewed release
  controls. This migration does not dispatch a standalone release or rebuild b86.
- GHCR packages do **not** move namespace automatically. Future regular image and
  cache publication uses `ghcr.io/isbase64/myapp`; future standalone releases use
  `ghcr.io/isbase64/quangit-standalone`. Verify real push/private digest pull.
  The old certified regular rollback pair remains
  `b851379fa3f09b6f9eca0d05b477e61dd34b7aea` /
  `ghcr.io/ismd5/myapp@sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660`,
  with source label `https://github.com/ismd5/myapp`. Require that exact pair in
  all three disposable rollback tests; never pretend its digest exists in the
  new namespace. Existing private/public b86 mirrors stay untouched.

## Reviewed deployment and verification

The ordinary gated deployment workflow recognizes only the exact old production
origin `git@github-quangit-aws:ismd5/myapp.git` and new
`git@github-quangit-aws:isbase64/myapp.git`. It migrates the former to the latter,
keeps the SSH alias/private key and rejects unrelated origins. The AWS entry point also exports the new repository context before calling any
already installed host CI verifier, preserving its token file and failed-gate exit.
This occurs through verified-main CI, never by manual production SSH. CI, Fleet, capacity, runtime
SHA/readiness, migration compatibility, source/GHCR mode and data-plane preservation
gates remain mandatory. A legitimate Fleet rejection remains blocked.

Tests run on **Ubuntu 24.04 LTS on quangpro** only. Required GitHub CI, exact-head
lab verification, normal merge and post-merge evidence remain separate from local
unit results; no Full CI, OS matrix, new VM, production GHCR activation or manual
VPS1/2/Fleet/Load Balance action is authorized by this transfer. Old workflow runs
with hard-coded former-owner guards must not be blindly retried as new-owner
certification. Record exact new commit/run results in the migration PR.
