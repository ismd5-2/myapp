# Release workflow

Git is the source of truth; ZIP files are release/checkpoint artifacts only.

For a new VPS, host migration, updates and recovery, follow [DEPLOYMENT.md](DEPLOYMENT.md). Update that guide in the same PR whenever installation or deployment requirements change; see the maintenance rule in [AGENTS.md](AGENTS.md).

## One-time repository setup

```bash
git init
git add .
git commit -m "chore: import QuangIT phase 12"
git branch -M main
```

Add a private remote when one is available. Never commit `.env`, `backups/`, logs, or `node_modules/`.

## Before every checkpoint/release

```bash
npm install
npm run release:check
git status --short
git add .
git commit -m "release: phase 12"
git tag phase-12
```

For the final release use an annotated semantic tag such as `git tag -a v1.0.0 -m "QuangIT v1.0.0"`.

## Rules

- A release must be built from a clean Git commit/tag.
- Do not hand-edit or fabricate `package-lock.json`; generate it with `npm install` on a networked development/server environment and commit it once dependencies are resolved.
- Keep secrets in `.env`/deployment configuration only.
- Run `npm run release:check` before creating a ZIP. Routine deployment requires related tests and Fast CI; Full CI follows [CI_POLICY.md](docs/CI_POLICY.md).
- Record user-visible/operational changes in `CHANGELOG.md`.
