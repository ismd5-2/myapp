# Addon Trust, Isolation & Lifecycle

Core release: **1.37.0**

P6 hardens the addon platform around four boundaries: package trust, capability approval, resource budgets, and addon-local failure containment.

## Trust model

Every inspected addon receives two hashes:

- `digest`: SHA-256 of the ZIP bytes.
- `contentDigest`: stable SHA-256 over sorted package file names + exact file bytes.

ZIP timestamps can change `digest`; identical addon content keeps the same `contentDigest`.

Official checked-in addons are trusted only when:

1. addon ID exists in the official library;
2. version matches;
3. `contentDigest` matches the current checked-in source.

Uploaded third-party addons are not trusted by a checkbox anymore. An admin must approve the exact `contentDigest`; native packages require an additional `allowNative=true` approval. Trust records are stored in `AddonTrust` and can be revoked later.

Revoking a checksum immediately disables and quarantines installed addons using that content hash.

## Legacy rollout

At startup P6 reconciles installed addons:

- official packages whose current installed content matches the official source are automatically backfilled as trusted;
- legacy third-party packages without durable trust fail closed: disabled, homepage removed, health set to `quarantined`, reason `trust:legacy_unverified`.

Before the 1.37.0 production rollout, all 14 currently installed production addons were checked read-only and their content hashes matched official source.

## Worker isolation

Worker addons run in a Node Worker with:

- bounded memory;
- bounded runtime;
- bounded per-addon concurrency;
- bounded host RPC calls;
- no production environment variables except `NODE_ENV`;
- Node permission mode with filesystem read access only to the addon package directory and the worker bootstrap file;
- static rejection of dynamic `require()` and non-relative external `require()` calls.

Worker addons cannot directly load `fs`, `child_process`, `http`, `https`, npm packages, core services, or arbitrary absolute files.

Network access is host-mediated through `api.network.request()` and requires `network:outbound`. The host path uses the existing SSRF-safe HTTP client, public DNS/IP enforcement, timeout/response limits, and a per-run request budget.

## Native addons

Native addons are **trusted process code, not a security sandbox**.

They may only run when the package checksum is trusted with `allowNative=true`. Native lifecycle hooks and routed requests receive timeout/failure monitoring and quarantine protection, but trusted native code still has Node process privileges by design.

This distinction is intentional and is shown in the Admin UI.

## Capability diff before update

Inspection returns a deterministic capability fingerprint. Updates require explicit approval when they add or widen any of:

- permissions;
- private/public routes;
- public browser assets;
- user access scope;
- native Node code;
- homepage capability;
- data schema version.

The admin must submit the exact capability fingerprint returned by inspection. A stale approval cannot authorize a different package/update.

## Data compatibility and migrations

Every manifest now has normalized fields:

- `dataVersion` (default `1`);
- `dataCompatibility` (default `[dataVersion]`).

An update is directly compatible when its `dataCompatibility` includes the currently installed data version. Incompatible changes require a native `migrate({from,to})` hook. Migration runs only after the incoming package is trusted, staged and validated, and before the active revision is switched.

A failed validation/migration keeps the previous addon revision active and removes the failed staged package. Addon-level backups/revision history are still created before successful replacement.

## Resource budgets

Budgets are computed from the manifest and exposed in Admin:

- upload/body size;
- response size;
- runtime timeout;
- worker memory;
- per-addon concurrency;
- host-call count;
- outbound network request count;
- job enqueue rate;
- hosted cron/timer count.

`jobs:enqueue` and `cron:manage` are native-only capabilities. Job enqueue is rate-limited per addon. `host.services.cron.every()` enforces a maximum number of recurring timers and all hosted timers are cleared on addon unload.

## Health and quarantine

Addon health states:

- `unknown`
- `healthy`
- `degraded`
- `quarantined`

Health updates match the installed ZIP digest. Each runtime failure increments the counters atomically. Only the operation that crosses the threshold records the quarantine event. A successful request that started before a new failure cannot reset that failure. A rejected request due to worker or native concurrency limits leaves health unchanged. The performance report tracks these rejections separately in `capacityRejected`.

Repeated worker/native runtime failures are counted in a rolling 5-minute window. Three failures quarantine that addon. Quarantine:

- removes homepage ownership;
- blocks addon access/dispatch;
- unloads the addon session;
- leaves core and other addons available;
- writes Audit Log;
- creates an Incident Center event.

Module Registry reports a quarantined addon as degraded without marking unrelated addons as quarantined.

Admin can run **Validate & recover**. Recovery re-checks the installed archive, current trust, worker/native validation and only then clears quarantine.

## Rollback

Update history retains the prior manifest, digest, settings, trust snapshot and backup reference.

Rollback validates the target revision before switching. If the data version is incompatible, the target revision must provide an appropriate migration hook. A failed rollback leaves the current revision in place.

## Audit coverage

P6 records lifecycle actions including:

- install/update;
- capability approval;
- trust approval/revocation/backfill;
- enable/disable;
- access/permission change;
- configuration/presentation/homepage changes;
- data migration;
- rollback;
- quarantine/recovery;
- uninstall/data deletion.

## Admin UX

`Admin → Tiện ích` uses Metronic cards/badges/action menus to display:

- Official / Trusted checksum / Legacy trust state;
- Healthy / Degraded / Quarantined health state;
- resource budget;
- archive and content SHA-256;
- capability diff before update;
- explicit native-code approval;
- Validate & recover action for quarantined addons.

Utility Library marks bundled addons as official and shows capability changes before an update.

## Regression evidence

P6 regression coverage includes:

- stable official content hash;
- exact checksum trust/revocation;
- capability fingerprint changes;
- worker env/filesystem isolation;
- direct network/external require rejection;
- host-mediated SSRF-safe network budget;
- worker timeout/hang handling;
- cron/job quotas;
- addon crash → quarantine while healthy addon/core remain available;
- failed upgrade preserves old revision and removes failed stage;
- rollback;
- trust revoke/re-approve/recover;
- legacy startup fail-closed;
- Metronic/mobile addon governance UI.
