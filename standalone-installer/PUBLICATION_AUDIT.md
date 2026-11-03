# QuangIT Standalone — Phase 12 publication audit (review-only)

The publication audit reads a sealed Phase 11 release and an independently pinned Ed25519 publisher public-key hash. It NEVER publishes a GitHub Release, offers an installer URL, runs Docker or edits a VPS. The repository PR #310 must remain Draft. VPS3 was deleted and VPS1/2 are not lab hosts.

## Offline

Run this from the independently checked out repository with a complete Phase 11 sealed release folder and a clean exact source commit.

    python3 standalone-installer/publication_audit.py --offline \
      --sealed /home/release/quangit-sealed \
      --source-root /home/release/quangit-source \
      --commit FULL_40_CHARACTER_SHA \
      --trusted-key-sha256 INDEPENDENT_ED25519_PUBLIC_KEY_DER_SHA256 --json

The offline check uses the existing Phase 11 real Ed25519 signature verification, complete ZIP and checksum inventory validation and clean Git/source comparison; it does not use a registry.

## Explicit online read-only check

On a separately trusted release-review machine, configure GitHub CLI (gh) for the private repository and authenticated GHCR, and a reviewed crane CLI with GHCR/Docker Hub read access. This check is not run by default.

    python3 standalone-installer/publication_audit.py --online \
      --sealed /home/release/quangit-sealed \
      --source-root /home/release/quangit-source \
      --commit FULL_40_CHARACTER_SHA \
      --trusted-key-sha256 INDEPENDENT_ED25519_PUBLIC_KEY_DER_SHA256 \
      --receipt /home/release/phase12-audit.json --json

The online check requires gh attestation verify of the app source/ref/workflow and runs only crane digest and crane config for exact digest-pinned app, official MongoDB and Redis refs. It requires matching manifest digest and linux/amd64 image config for all three services; unexpected, unavailable or altered results fail closed.

A repository digest and an official docker.io/library image name are NOT independent upstream publisher signatures, source provenance, acceptable vulnerability policy or runtime readiness. No result authorizes public publication or deployment. Every audit status sets readyForPublicRelease=false, readyToDeploy=false and productionCertified=false. The optional local JSON receipt is new, owner-private and no-overwrite.

## Remaining gates

Protected actual Phase10 app build and GitHub attestation, independent MongoDB/Redis upstream provenance review, publisher key approval, full fresh VPS lab runtime tests on Ubuntu/Debian/AlmaLinux, SELinux, aaPanel/Nginx, HTTPS and backup/restore. Only then separately design a manual, owner-approved GitHub Release publisher; never merge this Draft PR merely to run the publishing flow.

## Tests

    python3 -m unittest discover -s standalone-installer/tests -p test_publication_audit_smoke.py
    node --test test/unit/standalonePublicationAudit.test.js

The 10 committed smoke tests use a mocked Phase11 cryptographic boundary and mocked external registry. An additional 27-test expanded local suite passed in an isolated container but is not committed. No real registry, image build, server or publication was accessed or modified.

References:
https://cli.github.com/manual/gh_attestation_verify
https://github.com/google/go-containerregistry/blob/main/cmd/crane/doc/crane_digest.md
https://github.com/google/go-containerregistry/blob/main/cmd/crane/doc/crane_config.md
