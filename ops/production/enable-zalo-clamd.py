"""Operator-only activation on the already deployed AWS image. No image or source changes."""
import argparse
import copy
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import stat
import tempfile

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("aws_release", ROOT / "scripts/ci/aws-source-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


def plan(base, blueprint):
    release.contract(base, blueprint)
    template = release.module("production-compose-template")
    cfg = copy.deepcopy(base)
    app = cfg["services"]["app"]
    release.require(template.ZALO_SCAN_KEY not in app["environment"], "already_configured")
    app["environment"][template.ZALO_SCAN_KEY] = template.ZALO_SCAN_SOCKET
    app["volumes"].append(template.ZALO_SCAN_MOUNT)
    release.contract(cfg, blueprint)
    return cfg


def activate(runtime, before, candidate):
    ids = {k: v["Id"] for k, v in runtime.states.items() if k != "app"}
    image = runtime.states["app"]["Image"]

    def change(data, scan):
        release.atomic(release.COMPOSE, data)
        runtime.compose("config", "--quiet")
        runtime.start("app")
        runtime.ready("app", runtime.sha)
        runtime.preflight()
        release.require(runtime.states["app"]["Image"] == image and
                        all(runtime.states[k]["Id"] == v for k, v in ids.items()), "unexpected_recreation")
        if scan:
            runtime.compose("exec", "-T", "app", "node", "scripts/check-zalo-clamd.js")
        runtime.smoke(runtime.sha)

    with release.production_update():
        release.require(release.COMPOSE.read_bytes() == before, "configuration_changed")
        try:
            change(candidate, True)
        except (Exception, KeyboardInterrupt):
            change(before, False)
            raise


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("sha", help="verified running main SHA")
    cli.add_argument("--apply", action="store_true", help="back up configuration and recreate only the app")
    args = cli.parse_args()
    release.require(ROOT == release.APP and os.geteuid() == 0, "production_checkout_required")
    os.umask(0o077)
    lock = os.open("/tmp/quangit-deploy.lock", os.O_RDWR | os.O_NOFOLLOW)
    release.require(os.fstat(lock).st_uid == 0, "lock_owner")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    runtime = release.Production(args.sha)
    runtime.preflight()
    release.require(runtime.old == args.sha and not runtime.previous_editor, "runtime_changed")
    runtime.fleet_gate()
    template = release.module("production-compose-template")
    sock = Path(template.ZALO_SCAN_SOCKET)
    release.require(sock.resolve(strict=True) == sock and sock.is_socket() and
                    stat.S_IMODE(sock.stat().st_mode) == 0o660, "check_socket")
    cfg = plan(runtime.base, json.loads((ROOT / "ops/production/aws-source-compose.json").read_text()))
    runtime.command("docker", "run", "--rm", "--network", "none", "--read-only",
                    "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                    "-v", template.ZALO_SCAN_MOUNT, "-e", template.ZALO_SCAN_KEY + "=" + template.ZALO_SCAN_SOCKET,
                    runtime.states["app"]["Image"], "node", "scripts/check-zalo-clamd.js")
    print("PASS: scanner probe with current image", args.sha)
    if not args.apply:
        return
    before = release.COMPOSE.read_bytes()
    release.require(json.loads(before) == runtime.base, "configuration_changed")
    backup = Path(tempfile.mkdtemp(prefix="zalo-clamd-", dir="/root")) / "compose.json"
    release.atomic(backup, before)
    print("Backup", backup, flush=True)
    activate(runtime, before, json.dumps(cfg, indent=2).encode())
    print("PASS: Zalo scanner active", args.sha)


if __name__ == "__main__":
    try:
        main()
    except release.Blocked as error:
        raise SystemExit("BLOCKED: " + str(error)) from None
    except Exception:
        raise SystemExit("BLOCKED: check deployment lock, socket, private configuration and app health") from None
