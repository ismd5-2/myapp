#!/usr/bin/env bash
# Only dangling images explicitly eligible after all retention checks.
# No arguments = preview. --apply requires a separate operator decision.
set -Eeuo pipefail
umask 077
[[ $# -le 1 && ( ${1:---dry-run} == --dry-run || ${1:-} == --apply ) ]] || exit 64
exec /usr/bin/python3 -I - "${1:---dry-run}" <<'PY'
import datetime, fcntl, json, os, re, subprocess, sys, time
from pathlib import Path

STATE = Path(os.environ.get("ISMD5_RELEASE_STATE", "/var/lib/quangit-release/aws-source"))
ID = re.compile(r"sha256:[a-f0-9]{64}")
def docker(*args):
    return subprocess.check_output(["/usr/bin/docker", *args], timeout=15, text=True).splitlines()

def protected():
    if not STATE.is_absolute() or not STATE.is_dir() or STATE.resolve() != STATE:
        raise ValueError("Release state unavailable")
    keep = set()
    for path in [STATE / "state.json", *STATE.glob("*/state.json")]:
        if path.is_symlink() or path.parent.is_symlink() or path.stat().st_size > 2097152:
            raise ValueError("Invalid release state")
        data = json.loads(path.read_text())
        images = data["old_images"]
        if not isinstance(images,dict) or not images:
            raise ValueError("Missing rollback references")
        keep.update([data["image"], *images.values()])
    for label in ["io.ismd5.recovery", "io.quangit.recovery"]:
        keep.update(docker("image","ls","-aq","--no-trunc","--filter","label="+label))
    containers = docker("ps","-aq","--no-trunc")
    if containers:
        keep.update(docker("inspect","--type","container","-f","{{.Image}}",*containers))
    if not all(isinstance(key,str) and ID.fullmatch(key) for key in keep):
        raise ValueError("Invalid protected image ID")
    return keep

def eligible(key, cutoff):
    if not ID.fullmatch(key):
        raise ValueError("Invalid candidate")
    raw, = docker("image","inspect","-f","{{json .RepoTags}}|{{json .RepoDigests}}|{{.Created}}|{{.Id}}",key)
    tags, digests, created, current = raw.split("|")
    stamp = datetime.datetime.fromisoformat(created.replace("Z","+00:00"))
    if not stamp.tzinfo:
        raise ValueError("Missing image timezone")
    return current == key and not json.loads(tags) and not json.loads(digests) and stamp.timestamp() < cutoff

def run(apply):
    keep = protected()
    cutoff = time.time() - 72 * 3600
    candidates = set(docker("image","ls","--filter","dangling=true","--no-trunc","-q"))
    plan = [key for key in sorted(candidates-keep) if eligible(key,cutoff)]
    print("Protected IDs:",len(keep),"eligible:",len(plan),"mode:","apply" if apply else "preview")
    for key in plan:
        if not apply:
            print("Candidate:",key)
            continue
        if key in protected() or not eligible(key,cutoff):
            raise ValueError("Image changed; stopped")
        docker("image","rm","--no-prune",key)
        print("Removed:",key)

if __name__ == "__main__":
    if os.geteuid() != 0:
        raise SystemExit("Must run as root")
    locks = []
    for path in ["/run/lock/quangit-docker-image-prune.lock","/tmp/quangit-deploy.lock"]:
        fd = os.open(path, os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        locks.append(fd)
    run(sys.argv[1] == "--apply")
PY
