# Nginx Manager N0–N6

System → Infrastructure → Nginx Manager adds host/instance inventory, bounded logs,
service controls, owned configuration drafts, signed install/upgrade and persistent history.
Main changed since the saved plan from 3ccf53c20f664006e5180bf66bf9ca8a54dba381
to Repair Center 1.76.0, 72d619d04050e614a5038916c1e1c3a9bf93a19a; this work uses that baseline.

| Phase | Delivered |
| --- | --- |
| N0 | Identity, owner/version and explicit capabilities |
| N1 | Separate grants, bound previews, audit, SystemTask, capacity/deploy locks |
| N2 | File/journal cursors, filters, redaction, shared bounded live streams/export |
| N3 | Six background systemd actions and observed service/boot postflight |
| N4 | Private CAS drafts, owned templates, syntax/revision/route checks, rollback/restore |
| N5 | Signed apt/dnf dependency transactions, drift checks and recovery packages |
| N6 | Host, Mongo/HTTP, twelve browser layouts and disposable real OS acceptance |

## Permissions and ownership

Require nginx.read plus capacity.read for primary/custom hosts or vps.inspect for managed
nodes. Further grants: nginx.logs.read, nginx.logs.export, nginx.service.write,
nginx.config.read, nginx.config.write, nginx.install. Mutations require recent auth.
Existing Admin/device/session/CSRF checks remain. Realtime rechecks current session/grants.
App.socket delivers updates; bounded HTTP snapshots have no browser polling.

Accepted mutation profiles: Ubuntu 24.04, Debian 12, AlmaLinux 9.8. Other versions,
aaPanel, Fleet and container/controller instances remain read only here; use their
existing Load Balancing/Docker owner. System raw configuration editing is opt-in as described below. No shell, removal, firewall or new cert issuance.

## Root activation

Deploy installs root-owned mode 0600 /www/server/app-update/nginx-manager-host.py
and an exact Git release marker. Pinned forced-command SSH admits seven fixed actions.
Policy /www/server/app-update/nginx-manager.json must be root-owned mode 0600.
Missing policy disables writes. Example (review actual host ports/upstreams/probes):

    {"service":true,"config":true,"existingConfig":true,"packages":false,
     "upstreams":{"app":"http://127.0.0.1:3000"},
     "listenPorts":[8080],"probes":["http://127.0.0.1:3000/api/system/health"]}

Enable packages separately after signed sources/recovery artifacts are prepared.
Fleet/container configuration changes still belong to their controller. Fleet helper-only updates include Python but stay read only.

Templates touch only /etc/nginx/conf.d/quangit-managed-KEY.conf with its ownership marker.
Root policy fixes upstreams/listen ports. Revision headers and three stable probes prevent old
workers from certifying a failed reload. Failure restores only the owned file and tests/reloads/
verifies it. Raw backups and receipts remain private outside Mongo.

AlmaLinux stays SELinux Enforcing. Root selinuxUpstreamPorts permits at most eight approved
ports via scoped nginx-manager-upstream module/httpd_t port type. Existing ownership conflict
blocks; no global boolean or disabling SELinux. The signed transaction prepares
policycoreutils-python-utils when that root policy is configured.

## Packages and rescue

Preview captures full dependencies/candidates, rejects removal and rechecks transaction digest.
Use signed existing distro sources; no UI-added repo. Fresh installation uses an owned runtime
mask during packages, then stays stopped/disabled. Ports 80/443 must be free. Review configuration
before explicitly starting/enabling. Upgrade preserves active/inactive and enabled/disabled,
requires valid current configuration and restarts an active service onto its new binary.

recoveryPackages must map every replaced version to its exact retained old package under
/var/cache/apt/archives (name=version) or /var/cache/dnf (full NEVRA). Metadata is verified.
Retain signatures, original keys, private config backups and recovery SSH. Automatic config
rollback is distinct from package downgrade. Unknown requires inspecting dpkg/dnf, exact worker
and receipt via SSH before repair; never replay an uncertain transaction.

Receipts: /www/backup/app-updates/nginx-manager/OPERATION.json.
Workers: quangit-nginx-OPERATION.service. Verify the exact worker inactive before rescue.
Review /run/systemd/system/nginx.service against its owning receipt before removing a leftover
/dev/null mask; preserve unrelated overrides. Host workers durably release capacity and reconcile
interruptions. Shared deploy lock excludes deployment/Incident repair; backup admission remains.

## Logs and limits

Only discovered approved files and nginx.service messages. Raw env/backups never exported;
query values and known credentials, including OAuth token fields and sensitive Nginx headers, redacted. Review unusual custom formats before sharing.
Cursors report rotation/truncation gaps. Offline snapshots clear stale state and offer Retry. Fetch: 64 KiB, 500 lines, 16 KiB/line; viewer:
2,000 lines/one million characters. Download is the current redacted bounded window, not a full
archive. Combined/JSON fields support status/IP/time; unknown formats text; journal text/time.

Cluster limit: two distinct live sources and one shared collector; sixteen local viewers/four
per account. Departure/disconnect/revocation/expired session remove watchers. Failed collection
reports unavailable. History uses ten-row cursors/ninety-day retention. Unknown never auto-replays.

## Acceptance

Host tests cover redaction, injection, rotation/truncation, journal/filter cursors, actor/release
binding, private receipts, capacity protocol and mask ownership. Disposable loopback Mongo/HTTP
checks grants/CSRF, private CAS drafts, duplicate admission, drift and Unknown. Chromium covers
vi/en × light/dark × 320/390/1280, six tabs, actual draft/action flow, history, safe logs and Live/Pause.

Verified vendor KVM images test real signed install/upgrade with retained old packages, disabled
fresh install, six systemd actions, owned proxy route, failed-upstream rollback, file/journal and
exact-site restore on all three OS profiles, with AlmaLinux Enforcing. Only loopback SSH is
forwarded and preexisting resources preserved. See nginx-manager-acceptance.json for final helper
hash and sanitized results. Exact-head GitHub CI, release/Fleet gates and production runtime
verification remain separate authoritative release checks.

## Release lab checkpoint recovery

The pinned historical rollback image is 1.72.0. New migration records correctly block
code-only downgrade. The three cross-digest lab certifications capture a private,
checksummed BSON archive after stopping App/VPS Manager. After validating the candidate
ledger and injecting failure, they stop writers and restore only their unique internal
test database, then require the original old-source compatibility and health checks.
This certifies checkpoint data recovery. It does not authorize production to delete
migration records or start older code against newer schema. Production recovery keeps
its existing backup/checkpoint and migration review requirements.

## Existing system configuration files (1.78.0)

The owner requested editing the existing system Nginx files rather than restricting
the UI to new managed templates. Root policy existingConfig=true enables this for
root-owned, non-writable-by-other files discovered by nginx -T under /etc/nginx.
The UI uses server-generated file IDs, never caller paths. nginx.config.write,
recent auth, private CAS drafts and release/host/revision-bound approval still apply.
Open a file, save a private draft, preview before/after, and confirm the exact plan.
Reload server copy fetches the current content and revision from the server. A stale draft cannot apply over a changed file.

Raw file changes preserve UID/GID/mode, keep a private backup, test before signalling
reload, and require a new Nginx worker generation plus three successful website
probes. Failure restores the file under the same deploy lock. If Nginx was inactive,
saving does not start it. Files containing redacted values require SSH editing;
the redacted view is never written back over credentials. Maximum edit is 64 KiB.
Root policy probes must be configured before editing an active instance. Legacy
loopback URL probes work; HTTPS origin probes also accept:
{"url":"https://example.com/api/system/health","resolve":"example.com:443:127.0.0.1"}
HTTPS probes verify TLS and require HTTP 200 with the origin resolved explicitly.
The policy is host-owned and preserved by deploy; a missing policy disables mutations.
Enabling packages does not upgrade automatically: preview still verifies signed
sources, retained exact old packages and maintenance confirmation.

## Migrated system vhosts

Identify system Nginx by systemd ExecStart=/usr/sbin/nginx. A leftover aaPanel folder
is not evidence that aaPanel owns the service. Real aaPanel binaries still retain
their own controller. Root configRoots may add up to four absolute, canonical,
root-owned directories (minimum three path components). Only nginx -T-discovered
root-owned files in those roots are admitted; browser paths remain rejected.
Example for a migrated include:
"configRoots":["/www/server/panel/vhost/nginx/proxy/example.com"]
The operator must explicitly adopt the actual serving files; this does not change
Fleet/controller ownership or migrate a live aaPanel installation.
