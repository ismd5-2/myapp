# Standalone Installer

The public terminal flow downloads a small verified bootstrap, then prepares
Docker, authenticated private MongoDB/Redis and a new HTTPS site. The terminal
asks only for the domain and y/n confirmation; the existing web `/setup` page
creates the first administrator. End users need no Git/source checkout or GitHub login. Existing
Nginx/aaPanel sites, secrets, named volumes and migration/readiness gates are
preserved. Native/ARM installation remains outside this Docker/x86_64 scope.

See [ONLINE_INSTALL.md](ONLINE_INSTALL.md) for commands and
[GITHUB_PRIVATE_RELEASE.md](GITHUB_PRIVATE_RELEASE.md) for operator setup on
`isbase64/myapp` (repository ID1414460988). The active lab transport is
`lab.quangit.pro` while quangit2 is maintained. **The lab download channel is
active on signed source `b86cf76334dcf05e128007b7035eeab832ebba88` (core 1.72.3).**
The current owner-authorized acceptance scope is **Ubuntu 24.04 LTS x86_64,
clean host with system Nginx on quangpro only**. It does not claim a new twelve-OS
matrix. See [delivery status](REMAINING_ACCEPTANCE.md).

## Terminal installation

Run in a root shell on a supported x86_64 server, with a new app domain pointing
to that server. The lab hostname below serves the download; enter your own new
app hostname at the prompt.

```bash
curl -fsS https://lab.quangit.pro/install.sh -o install.sh && bash install.sh --distribution-host lab.quangit.pro
```

The [online guide](ONLINE_INSTALL.md) includes the curl/wget fallback, read-only
`--check`, host-plan `--dry-run`, prerequisites, y/n confirmation and the browser `/setup` flow.
The command requires an active verified channel and stops before service changes
if the release is unavailable or fails verification. A root shell needs no sudo
package; other authorized operators can use `sudo bash` for the final step.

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
