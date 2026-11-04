# Public terminal installation

The requested entry point is `https://test.quangit.pro/install.sh`. The user
downloads one small script and runs it; no Git checkout or manual ZIP extraction
is required. The bootstrap downloads a checksum-pinned Python client. That
client fetches and verifies the signed installer package automatically.

## Current availability

The public transport is implemented. **There is no approved signed installable
release or configured publisher key pin yet.** The channel therefore reports
`unavailable`, and invoking installation exits 3 before any host-service change.
Publishing the script is not acceptance of the unfinished cold install, HTTPS,
application rollback or real OS/aaPanel matrix. The existing source-preview ZIP
is not used as an installable release.

After the public endpoint is deployed, inspect its help or check availability:

```bash
URL=https://test.quangit.pro/install.sh
if command -v curl >/dev/null 2>&1; then
  curl --fail --show-error --silent --proto '=https' --tlsv1.2 -o quangit-install.sh "$URL"
else
  wget --https-only --max-redirect=0 -O quangit-install.sh "$URL"
fi && bash quangit-install.sh --check
```

The install invocation, **once a verified release is available**, is:

```bash
sudo bash quangit-install.sh --domain lab.example.com --experimental-lab
```

It requires Python 3, OpenSSL, curl or wget, trusted GitHub CLI attestation
verification, an existing working Docker/Compose installation and the existing
root-private lab authorization marker described in [APPLY_ENGINE.md](APPLY_ENGINE.md).
The client does not create the marker or grant itself permission to a host.
An interactive terminal displays the deployment plan and requires the exact
domain/commit confirmation before applying. `--dry-run --domain ...` previews
without applying. Do not use this experimental path for production.

The aaPanel example's `ipssl` option is not implemented. This client retains the
current engine's loopback-only app binding and review-only Nginx/aaPanel/TLS
proposal. It does not silently replace an existing site or claim public HTTPS
has been configured. TLS verification for downloads is always enabled.

## Public service scope

`ops/build-center/installer-public.js` is called before Build Center account
authentication. It serves only:

- `/install.sh` → `bootstrap.sh`;
- `/quangit-installer/client.py` → `online_install.py`;
- `/quangit-installer/latest.json` → release channel or explicit unavailable;
- `/quangit-installer/releases/<40-char-sha>/` followed by exactly
  `statement.json`, `publisher.sig`, `publisher-public.pem`,
  `image-receipt.json` or `release.zip`.

Files live in `/srv/quangit-standalone-public`, separate from existing uploads,
APKs, account records and signing keys. Only GET/HEAD are allowed. Directory
listing, unknown filenames, path traversal, symlink files and symlink release
directories are rejected. All responses use no-store and nosniff. Existing
catalog, upload, download, password and account routes keep their authentication.

Deploy the handler next to the existing server, add its import and one handler
call before account authentication, and copy only the two public bootstrap/client
files from the tested source. Preserve unrelated server handlers, including any
newer OTA routes on the host. Back up the original server, check Node syntax and
restart only `ismd5-build-center.service`. No Nginx/TLS rewrite is needed.

## Enabling a real release

The publisher must supply the protected manual workflow's exact-main attested
image receipt and a real Ed25519-signed v2 bundle. Approve the public key's DER
SPKI SHA-256 independently, then set `TRUSTED_PUBLISHER_KEY_SHA256` in the client
and regenerate the bootstrap's `client_sha256` in the same reviewed commit.
Never take the trust pin from the channel JSON or downloaded public key.

Place the five verified public release files under `releases/<commit>/`, then
atomically publish `latest.json` with `schemaVersion:1`, `status:"ready"` and the
exact `commit`. Keep the channel unavailable until all artifacts and access to
the immutable images/attestations are verified. The existing release workflow's
environment-review, administrative-enable and signature gates remain unchanged.

Before executing package code, the client verifies the pinned Ed25519 key,
signature, exact commit, ZIP/receipt hashes and bounded safe ZIP inventory. It
then uses existing bundle verification, approved image-name validation, source
receipt validation and real GitHub/Sigstore verification. Installation reuses
the current preflight, namespace ownership, local marker, confirmation and
volume-preserving apply engine. Local readiness now requires HTTP 200, true
readiness, exact release SHA and compatible migrations/healthy subsystems;
redirects and an unrelated HTTP 200 are rejected.
