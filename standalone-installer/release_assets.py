"""Reconstruct and upload a signed public candidate without publisher secrets."""

import base64
import os
import re
from pathlib import Path
import tempfile

import channel_rollout as rollout
import github_channel
from github_channel import RolloutError


def upload(source, sha, public_key, signature):
    github_channel.require_public()
    if rollout.current_main() != sha:
        raise RolloutError("Refusing to upload a stale candidate")
    rollout.require_evidence(sha)
    build = rollout.completed_build(sha)
    public_bytes = base64.b64decode(public_key, validate=True)
    signature_bytes = base64.b64decode(signature, validate=True)
    pem = rb"-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n"
    if not re.fullmatch(pem, public_bytes) or len(signature_bytes) != 64:
        raise RolloutError("Expected a public PEM and a detached Ed25519 signature")
    with tempfile.TemporaryDirectory(prefix="standalone-upload-") as tmp:
        work = Path(tmp)
        candidate = rollout.prepare_build(source, sha, build, work)
        public, sig = work / "publisher-public.pem", work / "publisher.sig"
        public.write_bytes(public_bytes)
        sig.write_bytes(signature_bytes)
        sealed, _, _ = rollout.verify_build(source, sha, work, candidate, sig, public)
        if rollout.completed_build(sha)["id"] != build["id"] or rollout.current_main() != sha:
            raise RolloutError("Main or the approved build changed before upload")
        github_channel.publish_assets(sha, sealed)


if __name__ == "__main__":
    upload(Path.cwd(), os.environ["GITHUB_SHA"], os.environ["PUBLIC_KEY"], os.environ["SIGNATURE"])
