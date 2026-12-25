"""Update only the app container of an authenticated Standalone installation."""

from __future__ import annotations

import copy
import contextlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import time
import urllib.request

import apply_engine
import deploy_engine
import https_ingress
import install_recovery
from distribution import OFFLINE_REGISTRY, runtime_images, selected_images
from online_install import HOSTS, RETIRED_COMMIT, NoRedirect, REPOSITORY, REPOSITORY_ID, REPO_SLUG, REPO_ID

UNIT = deploy_engine.installed_project() + "-update"
STATE = Path("/var/lib") / (UNIT + "r")

MIGRATIONS = r"""const f=require('node:fs'), c=require('node:crypto');
console.log(JSON.stringify(f.readdirSync('/app/migrations').filter(n=>/^\d{8}[_-].+\.js$/.test(n)).sort()
.map(n=>[n,c.createHash('sha256').update(f.readFileSync('/app/migrations/'+n)).digest('hex')])));"""
BACKUP = """const m=require('mongoose');
(async()=>{
  await m.connect(process.env.MONGO_URI);
  await require('./services/config').load();
  const api=require('./services/backup');
  const b=await api.create({pruneAfter:false,reason:'before-standalone-update'});
  if(!b.id) throw Error('backup_missing');
  const v=await api.inspect(b.id);
  if(!v.restorable||!v.filesRestorable||!v.checksummed) throw Error('backup_not_verified');
  await m.disconnect();
  process.stdout.write('STANDALONE_BACKUP '+JSON.stringify({id:b.id})+'\\n',()=>process.exit(0));
})().catch(()=>process.exit(1));"""


class UpdateError(ValueError):
    pass


def atomic_write(path: Path, data: bytes, mode: int = 0o600):
    if path.is_symlink():
        raise UpdateError("Refusing a symlink in the Standalone update state")
    fd, temporary = tempfile.mkstemp(prefix=".standalone-update-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            os.fchmod(file.fileno(), mode)
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        if path.exists():
            shutil.copystat(path, temporary, follow_symlinks=False)
        os.replace(temporary, path)
        parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(parent)
        finally:
            os.close(parent)
    finally:
        Path(temporary).unlink(missing_ok=True)


def save(path: Path, value: dict):
    atomic_write(path, (json.dumps(value, sort_keys=True) + "\n").encode())


def local_state() -> Path:
    STATE.mkdir(mode=0o700, exist_ok=True)
    if STATE.is_symlink() or STATE.resolve() != STATE or STATE.stat().st_uid != 0 or STATE.stat().st_mode & 0o077:
        raise UpdateError("Unsafe Standalone update directory")
    return STATE


def descendant(previous: str, target: str, statement=None):
    if previous == target or any(not re.fullmatch(r"[a-f0-9]{40}", sha) for sha in (previous, target)):
        raise UpdateError("Invalid Standalone update history")
    statement = statement or {}
    repository = statement.get("repository", REPOSITORY)
    repository_id = statement.get("repositoryId", REPOSITORY_ID)
    if (not isinstance(repository, str) or not REPO_SLUG.fullmatch(repository) or ".." in repository
            or not isinstance(repository_id, str) or not REPO_ID.fullmatch(repository_id)
            or statement.get("commit", target) != target):
        raise UpdateError("Unexpected Standalone release repository")
    if "firstParentHistory" in statement:
        history = statement["firstParentHistory"]
        if (not isinstance(history, list) or len(history) > 512 or target in history
                or any(not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{40}", sha) for sha in history)
                or len(set(history)) != len(history)):
            raise UpdateError("Invalid signed update history")
        if previous in history:
            return
        # Do not silently accept an unrelated release. For older installs
        # outside this window, the public API can independently prove ancestry.
        if len(history) < 512:
            raise UpdateError("The release is not a verified descendant of the installed commit")
    base = f"https://api.github.com/repos/{repository}"
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "ismd5-standalone-updater"}
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(urllib.request.Request(base, headers=headers), timeout=15) as response:
            source = json.loads(response.read(128 * 1024))
        if str(source.get("id")) != repository_id or source.get("full_name") != repository:
            raise UpdateError("Unexpected Standalone release repository")
        request = urllib.request.Request(f"{base}/compare/{previous}...{target}?per_page=1", headers=headers)
        with opener.open(request, timeout=15) as response:
            payload = json.loads(response.read(1024 * 1024 + 1))
    except (OSError, ValueError) as error:
        raise UpdateError("Could not verify the update's Git history") from error
    if payload.get("status") != "ahead" or payload.get("merge_base_commit", {}).get("sha") != previous:
        raise UpdateError("The release is not a verified descendant of the installed commit")


def paths(root: Path) -> dict[str, Path]:
    ingress = https_ingress.STATE / "private"
    return {"compose": root / "compose.json", "plan": root / "plan.json",
            "owner": root / "owner.json", "checkpoint": root / "state.json",
            "ingressOwner": ingress / "owner.json", "ingressReceipt": ingress / "receipt.json"}


def candidate_documents(before, manifest, app_image=None):
    old_plan = before["plan"]
    images = runtime_images(manifest["registryImages"], manifest.get("registryMirrors", {}))
    old_release = old_plan["release"]
    old_source = old_release.get("sourceImageDigests", old_release["imageDigests"])
    for service in ("mongodb", "redis"):
        if manifest["registryImages"][service] != old_source[service]:
            raise UpdateError("Database image changes require a separately verified migration")
    if app_image is not None:
        images["app"] = app_image
    sha = manifest["commit"]
    next_docs = copy.deepcopy(before)
    release = next_docs["plan"]["release"]
    release.update(version=manifest["version"], commit=sha, imageDigests={
        **old_plan["release"]["imageDigests"], "app": images["app"]
    })
    selected_images(manifest, release["imageDigests"])
    if release["imageDigests"] != manifest["registryImages"]:
        release["sourceImageDigests"] = {**manifest["registryImages"]}
    else:
        release.pop("sourceImageDigests", None)
    next_docs["compose"]["services"]["app"]["image"] = images["app"]
    generated = deploy_engine.build_compose(next_docs["plan"])
    if next_docs["compose"] != generated:
        raise UpdateError("Only an app-image change is eligible for automatic update")
    for name in ("owner", "checkpoint", "ingressOwner", "ingressReceipt"):
        next_docs[name]["commit"] = sha
    return next_docs


def resources(root):
    # Persist container IDs and start times for both data services across the whole switch.
    result = {}
    for service in ("mongodb", "redis"):
        container = apply_engine.compose(root, ["ps", "-q", service]).strip()
        if not re.fullmatch(r"[a-f0-9]{12,64}", container):
            raise UpdateError("Standalone database or Redis container is unavailable")
        result[service] = apply_engine.docker(["inspect", "--format", "{{.Id}} {{.State.StartedAt}}", container]).strip()
    return result


def probe(domain, port, sha):
    for _ in range(30):
        if apply_engine.ready(port, sha, timeout=3):
            if https_ingress.completed(domain, port, sha) is None:
                raise UpdateError("The Standalone HTTPS checkpoint is missing")
            return
        time.sleep(2)
    raise UpdateError("Updated application did not reach the expected release readiness")


def start_app(root):
    apply_engine.compose(root, ["up", "-d", "--no-deps", "--no-build", "--pull", "never", "app"])


def write_docs(root, stage, other):
    destinations = paths(root)
    for name, file in destinations.items():
        current = install_recovery.private_json(file)
        if current != stage[name] and current != other[name]:
            raise UpdateError("Installation configuration changed during the transaction")
    for name, file in destinations.items():
        if install_recovery.private_json(file) != stage[name]:
            save(file, stage[name])


def rollback(root, file, tx):
    before, after = tx["before"], tx["after"]
    domain = before["plan"]["domain"]
    port = int(before["plan"]["appBinding"].rsplit(":", 1)[-1])
    if resources(root) != tx["resources"]:
        raise UpdateError("Data services changed; manual rollback review is required")
    write_docs(root, before, after)
    start_app(root)
    probe(domain, port, before["owner"]["commit"])
    if resources(root) != tx["resources"]:
        raise UpdateError("Data service state changed during rollback")
    file.unlink()


def update(statement, manifest, domain, distribution_host, prior_release, *, offline=None):
    root, _, _, fixture = apply_engine.lab_paths()
    if fixture or os.geteuid() != 0:
        raise UpdateError("Updating a Standalone installation requires root")
    state = local_state()
    settings = state / "enrollment.json"
    if offline is None and (not settings.exists() or install_recovery.private_json(settings) != {
        "domain": domain, "distributionHost": distribution_host
    }):
        raise UpdateError("This domain and channel are not enrolled for automatic updates")
    journal = state / "transaction.json"
    if journal.exists():
        tx = install_recovery.private_json(journal)
        if tx["before"]["plan"]["domain"] != domain:
            raise UpdateError("Pending transaction belongs to another domain")
        save(state / "last-failure.json", {"commit": tx["after"]["owner"]["commit"]})
        rollback(root, journal, tx)
        return {"status": "interrupted-update-rolled-back", "commit": tx["before"]["owner"]["commit"]}

    owner, checkpoint, plan = install_recovery.identity(root, domain)
    installed_offline = all(
        image.startswith(OFFLINE_REGISTRY + "/") for image in plan["release"]["imageDigests"].values()
    )
    if (offline is not None) != installed_offline:
        raise UpdateError("Update transport must match the installed online or offline profile")
    if checkpoint["state"] != "ready-local":
        raise UpdateError("Complete the existing installation before updating")
    current, target = owner["commit"], statement["commit"]
    if current == target:
        return {"status": "up-to-date", "commit": current}
    if (state / "last-failure.json").is_file():
        failed = install_recovery.private_json(state / "last-failure.json")
        if failed.get("commit") == target:
            raise UpdateError("A previous attempt failed for this commit; review before retrying")
    old_statement, old_manifest = prior_release(current)
    if "repositoryId" in old_statement and old_statement["repositoryId"] != statement.get("repositoryId"):
        raise UpdateError("Standalone update repository changed")
    if offline is None:
        descendant(current, target, statement)
    else:
        offline.verify_ancestry(current, target)
    install_recovery.validate(root, domain, old_statement, old_manifest)
    port = int(plan["appBinding"].rsplit(":", 1)[-1])
    if not apply_engine.ready(port, current):
        raise UpdateError("The current Standalone app is not ready")
    if https_ingress.completed(domain, port, current) is None:
        raise UpdateError("The current Standalone HTTPS checkpoint is missing")
    before = {name: install_recovery.private_json(file) for name, file in paths(root).items()}
    from install_session import pull_images

    candidate_documents(before, manifest)
    with offline.registry() if offline is not None else contextlib.nullcontext():
        pulled = pull_images(manifest, distribution_host, ("app",))
    after = candidate_documents(before, manifest, pulled["app"])
    app = apply_engine.compose(root, ["ps", "-q", "app"]).strip()
    if not re.fullmatch(r"[a-f0-9]{12,64}", app):
        raise UpdateError("The current Standalone app container is unavailable")
    image = after["compose"]["services"]["app"]["image"]
    baseline = json.loads(apply_engine.docker(["exec", app, "node", "-e", MIGRATIONS]))
    candidate = json.loads(apply_engine.docker(
        ["run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL", image, "node", "-e", MIGRATIONS]))
    if baseline != candidate:
        raise UpdateError("Migration files changed; an unattended switch cannot guarantee rollback")
    output = apply_engine.docker(["exec", app, "node", "-e", BACKUP], timeout=300)
    receipts = [line.removeprefix("STANDALONE_BACKUP ") for line in output.splitlines()
                if line.startswith("STANDALONE_BACKUP ")]
    if len(receipts) != 1 or not json.loads(receipts[0]).get("id"):
        raise UpdateError("A verified Standalone backup is required")
    data_services = resources(root)
    tx = {"before": before, "after": after, "resources": data_services}
    save(journal, tx)
    try:
        write_docs(root, after, before)
        start_app(root)
        probe(domain, port, target)
        if resources(root) != data_services:
            raise UpdateError("Data service state changed during update")
    except Exception as error:
        save(state / "last-failure.json", {"commit": target})
        rollback(root, journal, tx)
        raise UpdateError("Standalone update failed and the previous version was restored") from error
    journal.unlink()
    result = {"status": "updated", "commit": target, "previousCommit": current}
    if "pusherHost" in plan:
        result["pusher"] = install_recovery.restore_pusher(plan, offline is not None)
    return result


def enroll(domain, distribution_host, client: Path):
    root, _, _, fixture = apply_engine.lab_paths()
    if fixture or os.geteuid() != 0:
        raise UpdateError("Enrolling Standalone updates requires root")
    owner, checkpoint, plan = install_recovery.identity(root, domain)
    if owner["commit"] == RETIRED_COMMIT:
        raise UpdateError("Standalone 1.72.3 requires a manual migration before enrolling updates")
    port = int(plan["appBinding"].rsplit(":", 1)[-1])
    if checkpoint["state"] != "ready-local" or not apply_engine.ready(port, owner["commit"]):
        raise UpdateError("Complete the existing installation before enrolling updates")
    if any(image.startswith(OFFLINE_REGISTRY + "/") for image in plan["release"]["imageDigests"].values()):
        raise UpdateError("Use a signed offline update bundle for this installation")
    state = local_state()
    source = state / "client.py"
    settings = state / "enrollment.json"
    enrollment = {"domain": domain, "distributionHost": distribution_host}
    if settings.exists():
        previous = install_recovery.private_json(settings)
        if previous.get("domain") != domain or previous.get("distributionHost") not in (*HOSTS, "auto"):
            raise UpdateError("An existing update enrollment uses another domain or unknown channel")
    units = Path("/etc/systemd/system")
    definitions = (
        ("service", f"[Service]\nType=oneshot\nUMask=0077\nTimeoutStartSec=40min\n"
                    f"ExecStart=/usr/bin/python3 {source} --update --domain {domain} --distribution-host {distribution_host} --json\n"),
        ("timer", "[Timer]\nOnCalendar=hourly\nPersistent=true\nRandomizedDelaySec=10m\n"
                  "[Install]\nWantedBy=timers.target\n"),
    )
    for suffix, _ in definitions:
        path = units / (UNIT + "." + suffix)
        if path.is_symlink() or (path.exists() and not path.read_bytes().startswith((b"# ISMD5 Standalone updater\n", b"# QuangIT Standalone updater\n"))):
            raise UpdateError("An unrelated service is using the Standalone updater's name")
    atomic_write(source, client.read_bytes())
    save(settings, enrollment)
    for suffix, content in definitions:
        atomic_write(units / (UNIT + "." + suffix), ("# ISMD5 Standalone updater\n" + content).encode(), 0o644)
    https_ingress.run(["systemctl", "daemon-reload"], timeout=30)
    https_ingress.run(["systemctl", "enable", "--now", UNIT + ".timer"], timeout=30)
    return {"status": "updates-enrolled"}
