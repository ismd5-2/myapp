# Standalone Installer

The public terminal flow downloads a small verified bootstrap, then prepares
Docker, authenticated private MongoDB/Redis and a new HTTPS site. The terminal
asks only for the domain and y/n confirmation; the existing web `/setup` page
creates the first administrator. End users need no Git/source checkout or GitHub login. Existing
Nginx/aaPanel sites, secrets, named volumes and migration/readiness gates are
preserved. Native/ARM installation remains outside this Docker/x86_64 scope.

## Terminal installation

After the first verified channel activation, download the bootstrap from GitHub
on the target Ubuntu 24.04 LTS x86_64 server. Verify the release before installing.
Use a new application domain pointing to the target server.

```bash
curl -fsS https://raw.githubusercontent.com/ismd5-2/myapp/gh-pages/install.sh -o install.sh &&
  bash install.sh --check --json && bash install.sh
```

GitHub Raw serves the small channel files from `gh-pages`. GitHub Releases
holds the signed ZIP and proofs. The app uses a public GHCR digest, with the
official MongoDB and Redis digests on Docker Hub. No distribution VPS or
GitHub Pages configuration is required. See [release and enrollment instructions](ONLINE_INSTALL.md)
and [publisher setup](GITHUB_PRIVATE_RELEASE.md). Earlier Lab measurements
describe historical releases.

## Scope and measured acceptance

See [OS_SUPPORT.md](OS_SUPPORT.md) for adapter profiles and the distinction
between current Ubuntu-only acceptance and historical multi-OS evidence. Installation
creates an isolated Compose project, keeps database ports private and binds the
app loopback behind verified HTTPS. Existing sites, data and explicit operator
settings are protected by ownership checks. A recognized failed installation can [resume its original verified release](RECOVERY.md)
without recreating its secrets or volumes. Unknown installations remain blocked.

The publisher signature, independent app/ZIP Sigstore proofs, immutable image
digests, exact-SHA readiness and compatible migrations are mandatory. Public
downloads need no account; existing account and administration routes keep
authentication. No Fleet enrollment, Load Balance or production changes are part
of the standalone command.

[Measured lab evidence](LAB_ACCEPTANCE_2026-11-10.md) distinguishes actual operations
from unit fixtures, historical candidates and production certification. The
[historical component notes](HISTORICAL_COMPONENTS.md) document the original
planner/experimental modules and their development stages.
