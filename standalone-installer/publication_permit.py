#!/usr/bin/env python3
"""Verify a short-lived external publisher approval before any registry write.

This replaces unavailable private-repository environment reviewers with a
cryptographic gate. It never holds a private key or issues its own approval.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import time

from oci_release import REPO
from online_install import TRUSTED_PUBLISHER_KEY_SHA256, REPOSITORY_ID, REPO_SLUG, REPO_ID

WORKFLOW = REPO + "/.github/workflows/standalone-image-release.yml@refs/heads/main"
KIND = "ismd5-standalone-publication-permit-v1"
MAX_TTL = 7200


class PermitError(Exception):
    pass


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode() + b"\n"


def expected_inputs(commit, base_image, mongodb, redis, *, distribution_host="test.quangit.pro"):
    if not REPO_SLUG.fullmatch(REPO) or ".." in REPO or not REPO_ID.fullmatch(REPOSITORY_ID):
        raise PermitError("Permit requires the approved source repository")
    if (
        not re.fullmatch("[a-f0-9]{40}", commit)
        or not re.fullmatch(r"docker\.io/library/node:22-alpine@sha256:[a-f0-9]{64}", base_image)
        or not re.fullmatch(r"docker\.io/library/mongo@sha256:[a-f0-9]{64}", mongodb)
        or not re.fullmatch(r"docker\.io/library/redis@sha256:[a-f0-9]{64}", redis)
    ):
        raise PermitError("Permit requires the exact source and approved immutable image references")
    if distribution_host not in ("test.quangit.pro", "lab.quangit.pro"):
        raise PermitError("Unapproved distribution hostname")
    return {
        "schemaVersion": 1,
        "kind": KIND,
        "repository": REPO,
        "repositoryId": REPOSITORY_ID,
        "workflow": WORKFLOW,
        "commit": commit,
        "baseImage": base_image,
        "mongodb": mongodb,
        "redis": redis,
        "distributionHost": distribution_host,
    }


def prepare(commit, base_image, mongodb, redis, *, now=None, ttl=3600, distribution_host="test.quangit.pro"):
    now = int(time.time()) if now is None else now
    if type(now) is not int or type(ttl) is not int or not 1 <= ttl <= MAX_TTL:
        raise PermitError("Invalid permit lifetime")
    return {
        **expected_inputs(commit, base_image, mongodb, redis, distribution_host=distribution_host),
        "issuedAt": now,
        "expiresAt": now + ttl,
        "nonce": secrets.token_hex(16),
    }


def verify(envelope, expected, *, now=None, pin=TRUSTED_PUBLISHER_KEY_SHA256):
    now = int(time.time()) if now is None else now
    if not isinstance(envelope, dict) or set(envelope) != {"statement", "signature", "publicKey"}:
        raise PermitError("Missing signed publication permit")
    statement = envelope["statement"]
    if (
        not isinstance(statement, dict)
        or set(statement) != set(expected) | {"issuedAt", "expiresAt", "nonce"}
        or any(type(statement.get(k)) is not type(v) or statement[k] != v for k, v in expected.items())
    ):
        raise PermitError("Permit differs from the requested publication")
    issued, expires = statement["issuedAt"], statement["expiresAt"]
    if (
        type(issued) is not int
        or type(expires) is not int
        or issued > now + 60
        or not issued <= now < expires
        or not 1 <= expires - issued <= MAX_TTL
        or not isinstance(statement["nonce"], str)
        or not re.fullmatch("[a-f0-9]{32}", statement["nonce"])
    ):
        raise PermitError("Publication permit is expired or has an invalid lifetime")
    try:
        signature = base64.b64decode(envelope["signature"], validate=True)
        public = envelope["publicKey"].encode("ascii")
        if len(signature) != 64 or not 1 <= len(public) <= 16384:
            raise ValueError("Invalid signature/key length")
        with tempfile.TemporaryDirectory(prefix="ismd5-permit-") as folder:
            root = Path(folder)
            key = root / "publisher.pem"
            key.write_bytes(public)
            der = subprocess.run(
                ["openssl", "pkey", "-pubin", "-in", str(key), "-outform", "DER"],
                capture_output=True,
                check=True,
                timeout=15,
            ).stdout
            if (
                len(der) != 44
                or der[:12].hex() != "302a300506032b6570032100"
                or hashlib.sha256(der).hexdigest() != pin
            ):
                raise PermitError("Permit signer differs from the independently pinned Ed25519 publisher")
            payload = root / "statement.json"
            payload.write_bytes(canonical(statement))
            sig = root / "signature"
            sig.write_bytes(signature)
            subprocess.run(
                [
                    "openssl",
                    "pkeyutl",
                    "-verify",
                    "-pubin",
                    "-inkey",
                    str(key),
                    "-rawin",
                    "-in",
                    str(payload),
                    "-sigfile",
                    str(sig),
                ],
                capture_output=True,
                check=True,
                timeout=15,
            )
    except (OSError, ValueError, TypeError, AttributeError, subprocess.SubprocessError) as error:
        raise PermitError("External publication permit signature verification failed") from error
    return {
        "publicationPermitVerified": True,
        "commit": statement["commit"],
        "expiresAt": expires,
        "statementSha256": hashlib.sha256(canonical(statement)).hexdigest(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--action", choices=("prepare", "verify"), required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--base-image", required=True)
    parser.add_argument("--mongodb", required=True)
    parser.add_argument("--redis", required=True)
    parser.add_argument(
        "--distribution-host", choices=("test.quangit.pro", "lab.quangit.pro"), default="test.quangit.pro"
    )
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    expected = expected_inputs(
        args.commit, args.base_image, args.mongodb, args.redis, distribution_host=args.distribution_host
    )
    if args.action == "prepare":
        if not args.output or not args.output.is_absolute() or args.output.is_symlink():
            raise PermitError("A new absolute unsigned-statement output path is required")
        statement = prepare(
            args.commit, args.base_image, args.mongodb, args.redis, distribution_host=args.distribution_host
        )
        fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "wb") as output:
            output.write(canonical(statement))
        print(json.dumps({"unsignedStatementPrepared": True, "publicationApproved": False}))
    else:
        raw = os.environ.get("ISMD5_PUBLICATION_PERMIT", "")
        if not 1 <= len(raw) <= 20000:
            raise PermitError("External signed publication permit is required")
        print(json.dumps(verify(json.loads(raw), expected), sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (PermitError, OSError, ValueError) as error:
        print(
            "PUBLICATION_PERMIT_BLOCKED="
            + (str(error) if isinstance(error, PermitError) else type(error).__name__)
        )
        raise SystemExit(3)
