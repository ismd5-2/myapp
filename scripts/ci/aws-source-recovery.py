#!/usr/bin/env python3
"""Recovery for verified, public AWS source transactions only. Never dispatch a workflow."""
import datetime
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
from contextlib import nullcontext
import re
import socket
import stat
import sys
import time

FILES = ("scripts/ci/aws-source-release.py", "scripts/ci/aws-source-recovery.py",
         "scripts/ci/production-target-compose-guard.py", "scripts/ci/production-compose-template.py",
         "scripts/verify-release-ci.php", "scripts/release-scope.php", "ops/production/aws-source-compose.json")
MODES = ("observe", "confirm", "restore", "queue")
WAIT_CI = {"main_sha_changed", "github_ci_unavailable", "public_recovery_source_ci_unverified",
           "recovery_fetch_unavailable", "ci_not_passed"}
TRANSIENT = {"docker_compose_failed", "candidate_readiness_timeout:app",
             "candidate_readiness_timeout:vps-manager", "recovery_interrupted"}
CONFIRM_RETRY = {"fleet_release_end_timeout", "recovery_route_pending", "docker_provider_check_failed",
                 "fleet_release_end_blocked:host_operation_busy", "fleet_release_end_blocked:fleet_operation_in_progress"}
LOCK = "/tmp/quangit-deploy.lock"
INTERVALS = (60, 120, 300)
UNIT = "ismd5-source-recovery"


def iso(when):
    return datetime.datetime.fromtimestamp(when, datetime.timezone.utc).isoformat()


def private(path, directory=False):
    meta = path.lstat()
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    if (not kind(meta.st_mode) or meta.st_uid != 0 or meta.st_mode & 0o077 or
            (not directory and (meta.st_size > 262144 or meta.st_nlink != 1))):
        raise ValueError("recovery_record_untrusted")
    return path


def record(path):
    result = json.loads(private(path).read_bytes())
    if not isinstance(result, dict):
        raise ValueError("recovery_record_invalid")
    return result


def digest(path):
    meta = path.lstat()
    if not stat.S_ISREG(meta.st_mode) or meta.st_uid or meta.st_mode & 0o022 or meta.st_size > 16777216:
        raise ValueError("untrusted_recovery_file")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def mount_ids(state):
    return sorted((m["Type"], m["Source"], m["Destination"], m["RW"]) for m in state["Mounts"])


def decision(mode, healthy, recovery, now):
    if recovery.get("blocked"):
        return "blocked"
    if recovery.get("next", 0) > now:
        return "waiting"
    if mode == "observe":
        return "would_confirm" if healthy else "would_restore"
    if healthy:
        return "confirm"
    if mode == "confirm":
        return "needs_restore"
    if recovery.get("confirmOnly") or recovery["attempts"] >= 2:
        return "blocked"
    return "restore"


def backoff(action, code, now):
    attempts = action["attempts"]
    if code.rsplit(":", 1)[-1] in WAIT_CI:
        phase = "waiting_ci"
    elif code in CONFIRM_RETRY or (code in TRANSIENT and attempts < 2):
        phase = "waiting"
    else:
        phase = "blocked"
    waits = action.get("waits", 0)
    # Bounded reconciliation attempts. Never turn an exhausted confirmation into a restart.
    if phase == "blocked" or waits >= 12:
        action.update(blocked=True, next=0)
        return "blocked"
    action.update(next=now + INTERVALS[min(waits, 2)], waits=waits + 1)
    return phase


def service_files(root):
    return {
        "service": f"""[Unit]
Description=Reconcile interrupted AWS source deployments
After=docker.service network-online.target
ConditionHost=ip-172-31-31-107
[Service]
Type=oneshot
User=root
UMask=0077
NoNewPrivileges=yes
TimeoutStartSec=infinity
ExecStart=/usr/bin/python3 -IB {root}/scripts/ci/aws-source-recovery.py --watch
""",
        "timer": """[Unit]
Description=Observe AWS source deployments on boot and every minute
[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=1s
[Install]
WantedBy=timers.target
"""}


class Recovery:
    def __init__(self, api, runtime):
        self.a = api
        self.r = runtime
        self.state = api.STATE
        self.status = api.PROGRESS.parent / "source-recovery.json"
        self.policy = self.state / "recovery-policy.json"

    def mode(self):
        if not os.path.lexists(self.policy):
            return "observe"
        policy = record(self.policy)
        mode = policy.get("mode")
        self.a.require(mode in MODES and policy.get("repositoryId") == self.a.repository_id()
                       and policy.get("repository") == self.r.repository, "recovery_policy_invalid")
        if mode != "observe":
            seen = record(self.state / "observations.json")
            self.a.require(seen.get("repositoryId") == self.a.repository_id()
                           and seen.get("repository") == self.r.repository
                           and len(set(seen["runs"])) >= 3, "recovery_observations_required")
        return mode

    def install(self):
        # The release workflow already checked the exact SHA, App, CI, lab and approved host.
        # The timer never executes a path taken from a journal or a newly fetched commit.
        a, r = self.a, self.r
        private(self.state, True)
        self.mode()  # Reject invalid policy before beginning a transaction.
        root = self.state / ("watch-" + r.sha)
        root.mkdir(mode=0o700, exist_ok=True)
        private(root, True)
        for name in FILES:
            source = a.ROOT / name
            payload = source.read_bytes()
            a.require(payload == r.command("git", "-C", str(a.APP), "show", r.sha + ":" + name, raw=True),
                      "recovery_source_mismatch")
            dest = root / name
            dest.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            a.atomic(dest, payload)
        a.atomic(root / "identity.json", a.canonical({"repository": r.repository, "repositoryId": a.repository_id()}))
        for suffix, unit in service_files(root).items():
            a.atomic(a.SYSTEMD_DIR / (UNIT + "." + suffix), unit.encode(), 0o644)
        r.command("systemctl", "daemon-reload")
        r.command("systemctl", "enable", "--now", UNIT + ".timer")
        r.command("systemctl", "is-active", "--quiet", UNIT + ".timer")

    def backup_stamp(self, journal, state):
        # Check the on-disk checkpoint too, including when App has already stopped.
        mount, = [m for m in state["Mounts"] if m["Destination"] == "/app/backups"]
        self.a.require(mount["Type"] == "volume" and re.fullmatch(r"[0-9T.Z-]{10,64}", journal["backup"]["id"]),
                       "recovery_backup_identity")
        root = Path(mount["Source"])
        directory = root / journal["backup"]["id"]
        self.a.require(directory.resolve(strict=True) == directory, "recovery_backup_path")
        result = {}
        for name in ("backup.json", "mongodb/manifest.json"):
            path = directory / name
            self.a.require(path.resolve(strict=True) == path and path.is_file() and path.stat().st_size < 16777216,
                           "recovery_backup_missing")
            result[name] = hashlib.sha256(path.read_bytes()).hexdigest()
        return result

    def verify_backup(self, j):
        root = Path(j["guard"]["backupRoot"]) / j["backup"]["id"]
        info = json.loads((root / "backup.json").read_bytes())
        files = [("source.tar.gz", info["source"]), ("files.tar.gz", info["files"])]
        for item in info["database"]["collections"]:
            self.a.require(re.fullmatch(r"[A-Za-z0-9_.-]{1,120}", item["name"]), "recovery_backup_manifest")
            files.append(("mongodb/" + item["name"] + ".ndjson", item))
        for name, entry in files:
            path = root / name
            self.a.require(path.resolve(strict=True) == path and path.is_file() and
                           path.stat().st_size == entry["bytes"], "recovery_backup_missing")
            actual = hashlib.sha256()
            with path.open("rb") as stream:
                for piece in iter(lambda: stream.read(1048576), b""):
                    actual.update(piece)
            self.a.require(actual.hexdigest() == entry["sha256"], "recovery_backup_changed")

    def arm(self, j):
        a, r = self.a, self.r
        directory = private(Path(j["directory"]), True)
        control = directory / "controller"
        for name in FILES:
            dest = control / name
            dest.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
            a.atomic(dest, (a.ROOT / name).read_bytes())
        self.check_identity(j)
        files = [directory / "compose.before.json", directory / "migrations.before",
                 *(directory / "helpers").iterdir(), *(control / name for name in FILES)]
        j["guard"] = {
            "version": 1, "environment": "production",
            "backup": self.backup_stamp(j, r.states["app"]),
            "backupRoot": next(m["Source"] for m in r.states["app"]["Mounts"] if m["Destination"] == "/app/backups"),
            "data": {n: mount_ids(r.states[n]) for n in a.DATA},
            "files": {str(p.relative_to(directory)): digest(p) for p in files},
        }
        j["recovery"] = {"attempts": 0, "first": int(time.time()), "phase": "armed", "sequence": 0}
        a.atomic(directory / "recovery-seal.json", a.canonical({"sha256": self.seal(j)}))

    def seal(self, j):
        mutable = ("state", "at", "failure", "recoveryFailure", "recovery")
        return hashlib.sha256(self.a.canonical({k: v for k, v in j.items() if k not in mutable})).hexdigest()

    def check_identity(self, j):
        a, r = self.a, self.r
        attempt = j["productionAttempt"]
        a.require(attempt["repositoryId"] == a.repository_id() and attempt["repository"] == r.repository
                  and re.fullmatch(r"[1-9][0-9]{0,15}", attempt["runId"])
                  and re.fullmatch(r"[1-9][0-9]{0,3}", attempt["attempt"])
                  and j["sha"] == r.sha and a.SHA.fullmatch(r.sha)
                  and a.SHA.fullmatch(j["old_sha"]) and j["old_runtime_sha"] == j["old_sha"] != r.sha
                  and not any(j.get(k) for k in ("editor", "previous_editor", "rollback"))
                  and j["backup"]["filesVerified"] is True and j["backup"]["checksummed"] is True,
                  "recovery_identity_mismatch")
        a.require(not os.path.lexists(a.MODE) and
                  r.git("config", "remote.origin.url") == f"git@github-quangit-aws:{r.repository}.git",
                  "recovery_source_changed")

    def check(self, j):
        a, r = self.a, self.r
        self.check_identity(j)
        g, action = j["guard"], j["recovery"]
        directory = Path(j["directory"])
        a.require(g["version"] == 1 and g["environment"] == "production" and directory.parent == self.state
                  and re.fullmatch(j["sha"] + "-[a-f0-9]{32}", directory.name)
                  and type(action["attempts"]) is int and 0 <= action["attempts"] <= 2, "recovery_record_invalid")
        private(directory, True)
        a.require(record(directory / "recovery-seal.json")["sha256"] == self.seal(j), "recovery_record_changed")
        private(directory / "helpers", True)
        for name, expected in g["files"].items():
            path = directory / name
            a.require(path.resolve() == path and digest(path) == expected, "recovery_file_changed")
        a.require(all(str(p.relative_to(directory)) in g["files"] for p in (directory / "helpers").iterdir()),
                  "recovery_helper_invalid")
        for name in FILES:
            path = a.ROOT / name
            a.require(not path.is_symlink() and path.is_file()
                      and hashlib.sha256(path.read_bytes()).hexdigest() == g["files"]["controller/" + name],
                      "recovery_bundle_changed")
        head = r.git("rev-parse", "HEAD")
        a.require(head in (j["old_sha"], j["sha"]) and not r.git("status", "--porcelain", "--untracked-files=no"),
                  "recovery_checkout_changed")
        old = json.loads((directory / "compose.before.json").read_bytes())
        a.contract(old, json.loads((a.ROOT / "ops/production/aws-source-compose.json").read_bytes()))
        actual = json.loads(private(a.COMPOSE).read_bytes())
        a.require(actual == old or actual == a.candidate(old, j["image"], True, "rw"), "recovery_compose_changed")
        states = {name: json.loads(r.command("docker", "inspect", a.PROJECT + "-" + name + "-1"))[0]
                  for name in (*a.DATA, *a.APPLICATION)}
        for n in a.DATA:
            item = states[n]
            a.require(item["Id"] == j["data_ids"][n] and item["Image"] == a.DATA_IMAGES[n]
                      and a.canonical(mount_ids(item)) == a.canonical(g["data"][n])
                      and item["State"]["Health"]["Status"] == "healthy", "recovery_data_changed")
        a.require(any(m["Source"] == g["backupRoot"] and m["Destination"] == "/app/backups"
                      for m in states["app"]["Mounts"]) and self.backup_stamp(j, states["app"]) == g["backup"],
                  "recovery_backup_changed")
        healthy = actual == old and head == j["old_sha"]
        for n in a.APPLICATION:
            item = states[n]
            image = j["old_images"][n]
            a.require(a.IMAGE.fullmatch(image) and r.command("docker", "image", "inspect", "--format", "{{.Id}}", image)
                      == image, "recovery_image_changed")
            env = dict(entry.split("=", 1) for entry in item["Config"]["Env"])
            is_old = (item["Image"], env.get("RELEASE_SHA")) == (image, j["old_sha"])
            a.require(is_old or (item["Image"], env.get("RELEASE_SHA")) == (j["image"], j["sha"]),
                      "recovery_writer_unknown")
            healthy = healthy and is_old and item["State"].get("Health", {}).get("Status") == "healthy"
        return healthy

    def publish(self, j, phase, mode, reason="", now=None):
        """Side-channel only. An audit or notification outage must never authorize or undo a rollback."""
        now = now or int(time.time())
        a = self.a
        attempt = j["productionAttempt"]
        action = j["recovery"]
        event = {**attempt, "environment": "production", "targetSha": j["sha"], "baselineSha": j["old_sha"],
                 "transaction": Path(j["directory"]).name[-32:], "mode": mode, "phase": phase,
                 "attempts": action["attempts"], "observedAt": iso(now),
                 "nextCheck": iso(action["next"]) if action.get("next") else None,
                 "sourceSha": action.get("source"), "failure": j.get("failure"),
                 "reason": reason or (j.get("recoveryFailure", "") if phase not in ("active", "rolled_back") else ""),
                 "alert": phase == "blocked" or (phase not in ("active", "rolled_back") and
                                                now - action.get("since", now) >= 900)}
        try:
            prior = record(self.status) if self.status.exists() else {}
            key = ("transaction", "phase", "mode", "attempts", "alert", "reason")
            changed = any(prior.get(k) != event[k] for k in key)
            a.atomic(self.status, a.canonical(event))
            if changed:
                audit = self.state / "recovery-audit.json"
                history = record(audit).get("events", []) if audit.exists() else []
                a.atomic(audit, a.canonical({"events": (history + [event])[-100:]}))
                print(("<3>" if event["alert"] else "<6>") + "AWS_RECOVERY " + phase +
                      " run=" + attempt["runId"] + " attempt=" + attempt["attempt"] + " reason=" + reason, flush=True)
        except (OSError, ValueError):
            print("<3>AWS_RECOVERY audit_unavailable", flush=True)

    def checkpoint(self, j, phase, mode, reason=""):
        action = j["recovery"]
        action["phase"] = phase
        action["sequence"] += 1
        self.r.mark(j, "recovery_required")
        self.publish(j, phase, mode, reason)

    def verify_source(self, j):
        a, r = self.a, self.r
        try:
            r.git("fetch", "origin", "main")
        except a.Blocked as exc:
            raise a.Blocked("recovery_fetch_unavailable") from exc
        source = r.git("rev-parse", "origin/main")
        a.require(a.SHA.fullmatch(source), "recovery_source_changed")
        j["recovery"]["source"] = source
        r.git("merge-base", "--is-ancestor", j["sha"], source)
        # Never execute C. Only a previously admitted, byte-identical verifier/controller may serve C.
        for name in FILES:
            a.require((a.ROOT / name).read_bytes() == r.command("git", "-C", str(a.APP), "show",
                      source + ":" + name, raw=True), "recovery_bundle_changed")
        r.prepare_public_recovery(source, j)

    def verify_runtime(self, j):
        a, r = self.a, self.r
        a.require(self.check(j), "recovery_identity_mismatch")
        path, states = r.inspect_services()
        a.require(Path(path) == a.COMPOSE, "active_compose_path_changed")
        resolved = json.loads(r.compose("config", "--format", "json"))
        a.module("production-target-compose-guard").verify_actual(resolved, states)
        a.runtime_semantics(resolved, states)
        for service in a.APPLICATION:
            r.ready(service, j["old_sha"])
        directory = Path(j["directory"])
        for f in (directory / "helpers").iterdir():
            a.require(digest(a.HOST_UPDATE / f.name) == digest(f), "recovery_helper_changed")
        for name in j["helper_absent"]:
            a.require(not os.path.lexists(a.HOST_UPDATE / name), "recovery_helper_changed")

    def confirm(self, j, mode):
        a, r = self.a, self.r
        old = j["old_sha"]
        action = j["recovery"]
        action["confirmOnly"] = True
        self.checkpoint(j, "confirming", mode)
        self.verify_runtime(j)
        if not action.get("smoke"):
            r.smoke(old)
            action["smoke"] = True
            self.checkpoint(j, "providers_verified", mode)
        # A previous attempt may have completed the routing switch and died before the receipt.
        evidence = r.scope_runtime(old)
        if not evidence.get("recoveryRouted") and not action.get("fleet"):
            r.finish_recovery_fleet(j)
            action["fleet"] = True
            self.checkpoint(j, "fleet_verified", mode)
        for sample in range(3):
            if sample:
                time.sleep(10)
            evidence = r.scope_runtime(old)
            a.require(evidence.get("state") == "VERIFIED" and evidence.get("deployedSha") == old
                      and evidence.get("image") == j["old_images"]["app"] and evidence.get("recoveryRouted") is True,
                      "recovery_route_pending")
        self.verify_runtime(j)
        action.update(phase="rolled_back", next=0, verifiedAt=iso(time.time()))
        r.mark(j, "rolled_back")
        self.publish(j, "rolled_back", mode)

    def recover(self, j, mode, inline=False):
        a, r = self.a, self.r
        action = j["recovery"]
        now = int(time.time())
        action.setdefault("since", action.get("first", now) if mode == "observe" and not inline else now)
        if action.get("blocked") or action.get("next", 0) > now:
            if inline:
                raise a.Blocked("recovery_deferred")
            return
        try:
            healthy = self.check(j)
            # Existing synchronous rollback remains enabled. Only the independent watcher is staged.
            plan = decision("restore" if inline else mode, healthy, action, now)
            if plan in ("would_confirm", "would_restore", "needs_restore"):
                self.publish(j, plan, mode)
                return
            a.require(plan in ("confirm", "restore"), "recovery_attempts_exhausted")
            self.checkpoint(j, "checking", mode)
            self.verify_backup(j)
            self.verify_source(j)
            if plan == "restore":
                a.require(not action.get("attempts") or j.get("recoveryFailure", "recovery_interrupted") in TRANSIENT
                          or action.get("interrupted"), "recovery_retry_forbidden")
                action.update(attempts=action["attempts"] + 1, interrupted=True)
                self.checkpoint(j, "restoring", mode)
                # A stale or replayed journal can never reuse a consumed operation number.
                slot = Path(j["directory"]) / ("restore-" + str(action["attempts"]))
                with slot.open("xb") as receipt:
                    receipt.write(a.canonical(j["productionAttempt"]))
                    receipt.flush()
                    os.fsync(receipt.fileno())
                self.checkpoint(j, "writers_fenced", mode)
                with nullcontext() if inline else a.production_update():
                    r.restore_writers(j)
                    action["interrupted"] = False
                    self.confirm(j, mode)
            else:
                # Only repair the known temporary verifier swap. No writer restart.
                saved = Path(j["directory"]) / "helpers/verify-release-ci.php"
                verifier = a.HOST_UPDATE / "verify-release-ci.php"
                if saved.exists() and digest(verifier) == digest(a.ROOT / "scripts/verify-release-ci.php") and digest(saved) != digest(verifier):
                    a.atomic(verifier, saved.read_bytes(), stat.S_IMODE(saved.stat().st_mode))
                self.confirm(j, mode)
        except Exception as exc:
            code = a.failure_code(exc)
            if mode == "observe" and not inline:
                self.publish(j, "blocked", mode, code)
                return
            j["recoveryFailure"] = code
            phase = backoff(action, code, int(time.time()))
            self.checkpoint(j, phase, mode, code)
            raise

    def reconcile(self, j, mode):
        a, r = self.a, self.r
        self.check_identity(j)
        directory = Path(j["directory"])
        a.require(directory.parent == self.state and re.fullmatch(j["sha"] + "-[a-f0-9]{32}", directory.name),
                  "recovery_record_invalid")
        private(directory, True)
        a.require(record(directory / "recovery-seal.json")["sha256"] == self.seal(j), "recovery_record_changed")
        if j["state"] in ("active", "rolled_back"):
            # A committed activation is never a candidate for another service operation.
            if j["state"] == "active":
                evidence = r.scope_runtime(j["sha"])
                if (evidence.get("state") != "VERIFIED" or evidence.get("deployedSha") != j["sha"]
                        or evidence.get("image") != j["image"]):
                    self.publish(j, "post_verification_pending", mode)
                    return
                self.observe_activation(j, mode)
            else:
                a.require(j["recovery"].get("phase") == "rolled_back" and j["recovery"].get("verifiedAt"),
                          "recovery_receipt_changed")
                evidence = r.scope_runtime(j["old_sha"])
                if (evidence.get("state") != "VERIFIED" or evidence.get("deployedSha") != j["old_sha"]
                        or evidence.get("image") != j["old_images"]["app"] or not evidence.get("recoveryRouted")):
                    self.publish(j, "blocked", mode, "recovery_route_pending")
                    return
            self.publish(j, j["state"], mode)
            if mode != "observe" and j["state"] == "rolled_back":
                self.receipt(j)
            return
        a.require(j["state"] in ("transitioning", "recovery_required"), "recovery_record_invalid")
        if j["recovery"].get("blocked") or j["recovery"].get("next", 0) > int(time.time()):
            self.publish(j, j["recovery"]["phase"], mode, j.get("recoveryFailure", ""))
            return
        if mode == "observe":
            self.recover(j, mode)
            return
        j.setdefault("failure", {"step": "interrupted", "reason": "release_interrupted"})
        self.recover(j, mode)
        if j["recovery"]["phase"] == "rolled_back":
            self.receipt(j)
            r.lease = j["lease"]
            r.release_capacity()

    def observe_activation(self, j, mode):
        attempt = j["productionAttempt"]
        key = attempt["runId"] + "-" + attempt["attempt"]
        file = self.state / "observations.json"
        seen = record(file) if file.exists() else {}
        if seen.get("repositoryId") != attempt["repositoryId"] or seen.get("repository") != attempt["repository"]:
            seen = {"repositoryId": attempt["repositoryId"], "repository": attempt["repository"], "runs": []}
        if mode == "observe" and key not in seen["runs"]:
            seen["runs"] = (seen["runs"] + [key])[-16:]
            self.a.atomic(file, self.a.canonical(seen))

    def receipt(self, j):
        # Repair only the matching host observation. Preserve GitHub's failed/cancelled conclusion.
        attempt = j["productionAttempt"]
        path = self.a.PROGRESS / (attempt["runId"] + "-" + attempt["attempt"] + ".json")
        prior = record(path)
        if prior.get("sha") != j["sha"] or prior.get("phase") == "rolled_back":
            return
        if "version" in prior and (prior.get("runId") != int(attempt["runId"]) or
                prior.get("attempt") != int(attempt["attempt"]) or prior.get("repositoryId") != attempt["repositoryId"]):
            raise ValueError("recovery_receipt_changed")
        event = dict(attempt, runId=int(attempt["runId"]), attempt=int(attempt["attempt"]),
                     phase="rolled_back", environment="production", version=1, sha=j["sha"], targetSha=j["sha"],
                     reason=j["failure"]["reason"], baselineSha=j["old_sha"], observedAt=j["recovery"]["verifiedAt"],
                     backupId=j["backup"]["id"], runtime={"state": "VERIFIED", "deployedSha": j["old_sha"],
                     "verifiedAt": j["recovery"]["verifiedAt"], "image": j["old_images"]["app"]})
        self.a.atomic(path, self.a.canonical(event))
        self.a.append_progress(path, j["sha"], {"phase": "rolled_back", "reason": event["reason"]})


    def wait_for_turn(self, lock):
        """Keep the original authorized job alive. The watcher has no Actions write permission."""
        a, r = self.a, self.r
        pointer = self.state / "state.json"
        if not os.path.lexists(pointer):
            return
        private(self.state, True)
        j = record(pointer)
        if j.get("state") not in ("transitioning", "recovery_required") or not j.get("guard"):
            return
        a.require(self.mode() == "queue", "unfinished_release_requires_recovery")
        attempt = j["productionAttempt"]
        a.require(attempt["repositoryId"] == a.repository_id() and attempt["repository"] == r.repository,
                  "recovery_source_changed")
        # Verify C's live Actions attempt before reserving. Rechecked again on admission.
        r.command("php", str(a.ROOT / "scripts/verify-release-ci.php"), r.sha)
        _, sha, run, number = a.progress_receipt()
        a.require(sha == r.sha, "queue_target_changed")
        transaction = Path(j["directory"]).name[-32:]
        key = f"{a.repository_id()}-production-{run}-{number}"
        file = self.state / "pending-deploy.json"
        previous = record(file) if file.exists() else {}
        if previous:
            a.require(re.fullmatch(r"[1-9][0-9]{0,15}-production-[1-9][0-9]{0,15}-[1-9][0-9]{0,3}",
                                   previous.get("key", "")), "queue_record_invalid")
        if previous.get("key") == key:
            raise a.Blocked("release_already_queued")
        source = os.environ.get("ISMD5_RELEASE_ENTRY", "github")
        a.require(source in ("auto", "admin", "github"), "queue_source_invalid")
        ticket = dict(key=key, transaction=transaction, sha=sha, source=source, runId=run,
                      attempt=number, repository=r.repository, repositoryId=a.repository_id(),
                      environment="production", created=int(time.time()), state="waiting")
        if previous.get("state") == "waiting" and previous.get("created", 0) < time.time() - 1800:
            a.atomic(self.state / ("queue-" + previous["key"] + ".json"),
                     a.canonical({**previous, "state": "expired"}))
            previous = {}
        if previous.get("state") == "waiting":
            # Only an older automatic request can be coalesced. Never retarget a manual approval.
            a.require(previous.get("source") == "auto" and source == "auto" and
                      int(previous["runId"]) < int(run), "approval_already_queued")
            ticket["superseded"] = previous["key"]
            a.atomic(self.state / ("queue-" + previous["key"] + ".json"),
                     a.canonical({**previous, "state": "superseded"}))
        a.atomic(file, a.canonical(ticket))
        a.update_progress("waiting_for_recovery")
        deadline = time.monotonic() + 1800
        while True:
            # Never sleep holding the transaction lock. Re-read both identities each time.
            fcntl.flock(lock, fcntl.LOCK_UN)
            time.sleep(10)
            fcntl.flock(lock, fcntl.LOCK_EX)
            a.require(record(file) == ticket, "queue_replaced")
            j = record(pointer)
            reason = None
            if Path(j["directory"]).name[-32:] != transaction:
                reason = "recovery_transaction_changed"
            elif self.mode() != "queue" or j["recovery"].get("blocked"):
                reason = "recovery_policy_blocked"
            elif time.monotonic() > deadline:
                reason = "queue_wait_timeout"
            elif j["state"] == "rolled_back":
                r.git("fetch", "origin", "main")
                if r.git("rev-parse", "origin/main") != sha:
                    reason = "main_sha_changed"
                else:
                    a.atomic(file, a.canonical({**ticket, "state": "admitted"}))
                    return
            if reason:
                a.atomic(file, a.canonical({**ticket, "state": reason}))
                raise a.Blocked(reason)

    def admit(self, analysis):
        a, r = self.a, self.r
        source = os.environ.get("ISMD5_RELEASE_ENTRY", "github")
        a.require(source != "auto" or os.environ.get("ISMD5_RELEASE_OWNER") != "admin", "admin_release_owned")
        pointer = self.state / "state.json"
        if not pointer.exists():
            return
        previous = record(pointer)
        if previous.get("state") != "rolled_back" or not previous.get("guard"):
            return
        a.require(analysis.get("baselineSha") == previous["old_sha"] and analysis.get("targetSha") == r.sha,
                  "recovery_baseline_changed")
        a.require(previous["productionAttempt"]["repository"] == r.repository and
                  previous["productionAttempt"]["repositoryId"] == a.repository_id(), "recovery_source_changed")
        # Normal scope is A..C. Separately compare B..C to quarantine a failed payload
        # even if a docs/Android change produced a different Git commit.
        reason = previous.get("failure", {}).get("reason")
        if reason not in ("fleet_release_end_blocked:main_sha_changed", "main_changed_before_activation"):
            change = json.loads(r.command("php", str(a.ROOT / "scripts/release-scope.php"), "analyze",
                                str(a.APP), previous["sha"], r.sha, str(a.repository_id()), timeout=28))
            a.require(change.get("state") == "UPDATE_AVAILABLE" and change.get("complete") is True and
                      change.get("applicationFixInputs", 0) > 0, "failed_application_unchanged")


def watch(a):
    a.require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == a.HOST,
              "approved_root_aws_target_required")
    os.umask(0o077)
    os.chdir("/")
    os.environ.clear()
    os.environ.update(HOME="/root", LANG="C.UTF-8", PATH="/usr/sbin:/usr/bin:/sbin:/bin",
                      GIT_TERMINAL_PROMPT="0", GIT_NO_REPLACE_OBJECTS="1")
    identity = record(a.ROOT / "identity.json")
    os.environ.update(UPDATE_GITHUB_REPOSITORY=identity["repository"],
                      UPDATE_GITHUB_REPOSITORY_ID=str(identity["repositoryId"]))
    private(a.STATE, True)
    if os.path.lexists(a.MODE):
        return
    fd = os.open(LOCK, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "r+") as lock:
        a.require(os.fstat(fd).st_uid == 0, "deployment_lock_owner")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        j = record(a.STATE / "state.json")
        if not j.get("guard"):
            return  # Older releases, editor, backup recovery and historical rollback are outside this protocol.
        r = a.Production(j["sha"])
        r.lock_fd = fd
        recovery = Recovery(a, r)
        mode = recovery.mode()
        r.recovery = recovery
        if j["state"] in ("transitioning", "recovery_required"):
            # An SSH process may have exited before a Compose migration audit finished.
            busy = r.command("docker", "ps", "-q", "--filter", "label=com.docker.compose.project=" + a.PROJECT,
                             "--filter", "label=com.docker.compose.oneoff=True")
            if busy:
                recovery.publish(j, "waiting", mode, "writer_active")
                return
        try:
            recovery.reconcile(j, mode)
        except Exception as error:
            if not j.get("recoveryFailure"):
                recovery.publish(j, "blocked", mode, a.failure_code(error))
            raise


if __name__ == "__main__":
    if sys.argv[1:] != ["--watch"]:
        raise SystemExit(2)
    spec = importlib.util.spec_from_file_location("aws_release", Path(__file__).with_name("aws-source-release.py"))
    controller = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(controller)
    try:
        watch(controller)
    except Exception as error:
        print("<3>AWS_RECOVERY " + controller.failure_code(error), file=sys.stderr)
        raise SystemExit(1)
