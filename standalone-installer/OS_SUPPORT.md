# Standalone installation profiles

The public HTTPS installer targets Docker Compose on x86_64. It downloads a
signed release and immutable images without a source checkout or GitHub login.
See [terminal installation](ONLINE_INSTALL.md), [current acceptance](REMAINING_ACCEPTANCE.md)
and [private GitHub release configuration](GITHUB_PRIVATE_RELEASE.md).

## Current release acceptance — 2026-11-10

Signed source `b86cf76334dcf05e128007b7035eeab832ebba88` / core 1.72.3 is
accepted only within the owner's selected **Ubuntu 24.04 LTS (Noble), x86_64,
clean system-Nginx** lab profile on quangpro. Other OS versions and aaPanel were
not tested for this release. No new AlmaLinux/Debian/other-Ubuntu runs or full
matrix were requested. The scoped evidence retains every within-profile
readiness, migrations, provenance, ownership, browser setup, recovery,
backup/restore and rollback gate. [Actual observations](LAB_ACCEPTANCE_2026-11-10.md).

## Implemented adapter profiles and historical evidence

The following table describes existing adapters, not current-release acceptance
on each listed profile. The twelve-case results below belong to historical 6c66.

| Distribution | Version              | Official Docker repository family | Host web server                        |
| ------------ | -------------------- | --------------------------------- | -------------------------------------- |
| Ubuntu       | 22.04 LTS / Jammy    | ubuntu                            | system Nginx or existing aaPanel Nginx |
| Ubuntu       | 24.04 LTS / Noble    | ubuntu                            | system Nginx or existing aaPanel Nginx |
| Ubuntu       | 26.04 LTS / Resolute | ubuntu                            | system Nginx or existing aaPanel Nginx |
| Debian       | 12 / Bookworm        | debian                            | system Nginx or existing aaPanel Nginx |
| Debian       | 13 / Trixie          | debian                            | system Nginx or existing aaPanel Nginx |
| AlmaLinux    | 9.x, tested base 9.8 | centos                            | system Nginx or existing aaPanel Nginx |

These are exact OS profiles; another distribution's `ID_LIKE` does not authorize
installation. ARM/native installation is outside this release. All twelve fresh clean-host/real-aaPanel cases passed on signed
source `6c66c04131e47418558fd332eb4d623d71fd25a8`, followed by an additional
fresh normal public-command case. See the [measured case table and evidence](LAB_ACCEPTANCE_2026-11-05.md).
Older-SHA cases and unit fixtures are not counted as this final-source matrix;
automated lab acceptance does not claim independent production certification.

Use a new DNS hostname that points to the target server, working outbound HTTPS,
Python 3, OpenSSL and curl or wget. Run the final command as root or with sudo.
The preflight enforces actual memory/disk, service inventory, listener ownership,
project namespace and domain checks before package or service changes.

A working Docker Engine and Compose plugin are reused. An existing engine
without Compose, conflicting packages/repositories or foreign Docker/Fleet data
requires operator review. Fresh provisioning verifies Docker's official signing
key and signed package metadata before installing exact matching CE/CLI builds.
RPM package epochs are preserved independently; existing engines are not replaced.

The installer reuses existing system/aaPanel Nginx and creates only its own new
vhost. A clean unoccupied host can install system Nginx. Apache/OpenLiteSpeed,
unknown listener ownership or an existing site/domain blocks installation.
Existing sites and explicit Nginx hash settings belong to their operator. A new
owned vhost sizes an otherwise unconfigured hostname hash, validates with
`nginx -t` and rolls back its exact owned bytes on failure. Certificates use
Certbot webroot and a scoped renewal timer.

MongoDB replica-set and Redis ACL ports remain private. The app binds loopback
behind HTTPS; acceptance requires HTTP200, the exact release SHA, healthy
subsystems and compatible migrations. The existing HTTPS `/setup` page creates
the first administrator after installation; the terminal collects no account
credentials. Existing project data is never replaced by a fresh installation.

On AlmaLinux, SELinux remains Enforcing. New bind trees and the selected loopback
proxy port receive scoped policy/labels. Acceptance checks auditd, kernel audit
state and actual AVCs before/after installation. Runtime denials and new unknown
AVC signatures require investigation. A pre-existing aaPanel component denial
is recorded with its pre-install signature/count; it is not silently called
zero AVCs or certification of every aaPanel component. Firewall rules and
unrelated application policies are retained.

`--check` verifies the signed release without installation. `--dry-run --domain
new.example.com` previews the host plan. Normal first installation asks for
one y/n confirmation, followed by browser setup. Recognized failed owned
installations resume their original signed release with data retained; see
[recovery instructions](RECOVERY.md). Low-level historical planner
and experimental apply documents describe internal components; they do not
replace the current public installation flow or its acceptance gates.

The deleted historical VPS3 is not a test target. The active authorized lab is
quangpro / `lab.quangit.pro`; quangit2 remains under maintenance. Preserve
existing lab users/nine volumes and the three separate Phase16 database volumes.

Official Docker references: [Ubuntu](https://docs.docker.com/engine/install/ubuntu/),
[Debian](https://docs.docker.com/engine/install/debian/),
[CentOS repository](https://docs.docker.com/engine/install/centos/).
