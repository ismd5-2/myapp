# Portable production deployment target

The production workflow is intentionally **manual** (`workflow_dispatch`) and retains
the exact verified SHA, Fleet gate, and GHCR/source-mode guard. This change does
not move any traffic, enable a deployment, or modify credentials.

## Settings

GitHub Actions repository **variables** (Settings → Secrets and variables → Actions → Variables):

| Variable | Default when unset | Purpose |
| --- | --- | --- |
| `QUANGIT_PRODUCTION_HOSTNAME` | `interdata.1701093923` | Exact `hostname` of the authorized production server. |
| `QUANGIT_PRODUCTION_APP_DIR` | `/www/wwwroot/quangit.pro` | Absolute path of the production Git checkout. |

Existing GitHub Actions **secrets** (Settings → Secrets and variables → Actions → Secrets):
`SERVER_HOST`, `SERVER_USER`, `SERVER_PORT`, and `SERVER_SSH_KEY`.
The workflow still uses these values for SSH and never prints them. When
migrating VPS, update the connection secrets only after the new server is ready.

## Migration cutover requirements

1. Verify the exact release image/commit, MongoDB, Redis, uploaded files,
   addons, custom assets, and backups on the destination. Do not deploy a newer
   commit as a side-effect of migration.
2. Migrate Fleet primary and its state safely; verify `/api/system/ready`
   and normal routing through the Fleet proxy (port 31080). Do not bypass
   the readiness gate.
3. Prepare a stable public/Elastic IP, HTTPS certificate renewal, backup
   retention and tested restore, and a working source checkout at the target
   `QUANGIT_PRODUCTION_APP_DIR`.
4. Quiesce writes on the old server and make a final consistent database and
   runtime-volume synchronization. Check hashes and core application flows.
5. Update the SSH secrets and the two repository variables. Trigger the
   production workflow for an **exact verified main SHA** only when the
   destination is running correctly; the workflow will still fail closed if the
   remote hostname differs.
6. Switch DNS only after production readiness is proven. Retain the old VPS
   for rollback. Keep the previous connection settings and restore points
   until monitoring is stable.

## Compatibility and limits

When the two new repository variables are unset, behavior remains compatible
with VPS1. The application directory must be absolute and contain a Git
checkout. Setting the hostname/checkout variables alone is **not** a complete
server migration: Fleet, database, SSH access, DNS, TLS, and system services
must all be migrated separately.

Do not merge this preparation PR or change production GitHub Actions settings
in the middle of an unfinished cutover.
