#!/usr/bin/env python3
"""AWS recovery coordinator. Only root-owned, previously deployed immutable images can be activated."""
import argparse
import datetime
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import time
import tempfile
import stat
import resource
import secrets

# Specific, stable recovery error codes. The coordinator never copies raw
# subprocess stderr (it may carry private config) into jobs or journals; it
# maps failures to these fixed codes and records sanitized diagnostics.
DIAGNOSTIC_CODES = {
    "docker_unavailable": "docker_service_unavailable",
    "image_not_found": "recovery_image_missing",
    "build_failed": "recovery_image_build_failed",
    "build_context_invalid": "recovery_build_context_invalid",
    "source_archive_missing": "recovery_source_archive_missing",
    "source_checksum_mismatch": "recovery_source_checksum_mismatch",
    "identity_mismatch": "recovery_image_identity",
    "sanity_failed": "recovery_built_image_sanity_failed",
    "inventory_mismatch": "backup_source_image_mismatch",
    "tool_image_missing": "recovery_tool_image_missing",
}


def error_code(error):
    """Map any failure to a specific, stable recovery code.

    Specific codes (``command_failed:docker``, ``recovery_image_identity`` …)
    are preserved instead of being collapsed into a generic ``recovery_failed``,
    so operators can act on the real cause. Unknown payloads fall back to a
    fixed code; raw subprocess text is never recorded.
    """
    raw = str(error or "").strip()
    if re.fullmatch(r"[a-z_]{1,100}", raw):
        return raw
    if re.fullmatch(r"[a-z_]+:[a-z_]+", raw):
        return raw
    for token, code in DIAGNOSTIC_CODES.items():
        if token in raw:
            return code
    lowered = raw.lower()
    if "no such image" in lowered or "is not known to the docker" in lowered:
        return DIAGNOSTIC_CODES["image_not_found"]
    if "docker" in lowered and ("daemon" in lowered or "is not running" in lowered):
        return DIAGNOSTIC_CODES["docker_unavailable"]
    if "build" in lowered:
        return DIAGNOSTIC_CODES["build_failed"]
    return "recovery_failed"


def require_safe_source(directory):
    """BK13: reject unsafe build contexts before a Docker build runs.

    The source comes from an uploaded/backed-up archive and is untrusted input.
    Reject symlinks, absolute-path escapes, and dangerous entries so a malicious
    archive cannot escape the build context or plant host-level artifacts.
    """
    directory = Path(directory)
    for root, dirs, files in os.walk(directory):
        root_path = Path(root)
        # Reject symlinks at any level; a build context must be plain files.
        for name in list(dirs) + list(files):
            candidate = root_path / name
            if candidate.is_symlink() or name.startswith(".env"):
                # Environment paths can carry secrets and must never enter a
                # build context, whether they are files or directories.
                raise RuntimeError("recovery_build_context_invalid")
    # Ensure the build context is a real directory (not a symlinked ancestor
    # escaping the extraction root). Symlinks at any level were already
    # rejected above; this guards the root itself.
    directory = Path(directory)
    if directory.is_symlink() or not directory.is_dir():
        raise RuntimeError("recovery_build_context_invalid")


def copy_verified_source(root, uid, gid, backup_id, destination, expected):
    """Copy volume bytes in a chroot as the app user, then hash the frozen copy."""
    if not re.fullmatch(r"[0-9T.Z-]{10,64}", str(backup_id)) or not re.fullmatch(r"[a-f0-9]{64}", str(expected)):
        raise RuntimeError("recovery_source_checksum_mismatch")
    if uid == 0 or gid == 0:
        raise RuntimeError("recovery_volume_owner")
    # Only a pre-opened private output descriptor crosses into the unprivileged
    # child; the privileged process never opens a path controlled by the app.
    limit = max(0, shutil.disk_usage(destination.parent).free - 64 * 1024**2)
    fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    pid = os.fork()
    if pid == 0:
        try:
            maximum = resource.getrlimit(resource.RLIMIT_NOFILE)[0]
            if maximum == resource.RLIM_INFINITY: maximum = 1048576
            for start, end in ((0, fd), (fd + 1, maximum)):
                os.closerange(start, end)
            os.chroot(root)
            os.chdir("/")
            os.setgroups([])
            os.setgid(gid)
            os.setuid(uid)
            flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
            parent = os.open("/", flags)
            try:
                folder = os.open(backup_id, flags, dir_fd=parent)
                try:
                    source_fd = os.open("source.tar.gz", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
                finally:
                    os.close(folder)
            finally:
                os.close(parent)
            with os.fdopen(source_fd, "rb") as source, os.fdopen(fd, "wb") as output:
                info = os.fstat(source.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
                    raise RuntimeError("invalid_source")
                copied = 0
                while True:
                    chunk = source.read(1024 * 1024)
                    if not chunk: break
                    copied += len(chunk)
                    if copied > info.st_size: raise RuntimeError("source_changed")
                    output.write(chunk)
                if copied != info.st_size: raise RuntimeError("source_changed")
                output.flush()
                os.fsync(output.fileno())
            os._exit(0)
        except BaseException:
            os._exit(1)
    os.close(fd)
    _, status = os.waitpid(pid, 0)
    if status:
        raise RuntimeError("recovery_source_archive_missing")
    digest = hashlib.sha256()
    with open(destination, "rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != expected:
        raise RuntimeError("recovery_source_checksum_mismatch")


def freeze_backup(root, uid, gid, backup_id, destination, manifest):
    """Copy only the inspected backup files through an unprivileged chroot.

    The destination is unreachable through the app-owned volume. After the
    child exits, its files become root-owned; tools receive a read-only bind.
    A later signed digest check detects replacements or changes during copying.
    """
    if uid == 0 or gid == 0 or not re.fullmatch(r"[0-9T.Z-]{10,64}", str(backup_id)):
        raise RuntimeError("recovery_snapshot_invalid")
    files = manifest.get("files") if isinstance(manifest, dict) else None
    size = manifest.get("bytes") if isinstance(manifest, dict) else None
    root_files = {"backup.json", "recovery.json", "signature.json", "source.tar.gz", "files.tar.gz"}
    if (not isinstance(files, list) or len(files) > 10000 or not files
            or any(not isinstance(name, str) for name in files) or files != sorted(set(files))
            or not {"backup.json", "mongodb/manifest.json"} <= set(files)
            or any(name not in root_files and name != "mongodb/manifest.json"
                   and not re.fullmatch(r"mongodb/[A-Za-z0-9_.-]{1,120}\.ndjson", name) for name in files)
            or not isinstance(size, int) or isinstance(size, bool) or size < 0):
        raise RuntimeError("recovery_snapshot_invalid")
    destination = Path(destination)
    private(destination.parent)
    # Preserve the release's Docker floor when the private journal shares that
    # filesystem; otherwise retain at least 512 MiB on the journal filesystem.
    reserve = 512 * 1024**2
    try:
        if destination.parent.stat().st_dev == Path("/var/lib/docker").stat().st_dev:
            reserve = 8 * 1024**3
    except FileNotFoundError:
        pass
    limit = max(0, shutil.disk_usage(destination.parent).free - reserve)
    if size > limit:
        raise RuntimeError("recovery_snapshot_capacity")
    destination.mkdir(mode=0o700)
    os.chown(destination, uid, gid)
    output_fd = os.open(destination, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        pid = os.fork()
        if pid == 0:
            try:
                maximum = resource.getrlimit(resource.RLIMIT_NOFILE)[0]
                if maximum == resource.RLIM_INFINITY: maximum = 1048576
                os.closerange(0, output_fd)
                os.closerange(output_fd + 1, maximum)
                os.chroot(root)
                os.chdir("/")
                os.setgroups([])
                os.setgid(gid)
                os.setuid(uid)
                flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
                volume = os.open("/", flags)
                try: source = os.open(backup_id, flags, dir_fd=volume)
                finally: os.close(volume)
                total = 0
                count = 0

                def copy_file(src, dst, name):
                    nonlocal total, count
                    count += 1
                    if count > 10000: raise RuntimeError("too_many_entries")
                    source_fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=src)
                    try:
                        st = os.fstat(source_fd)
                        if not stat.S_ISREG(st.st_mode) or st.st_size < 0 or total + st.st_size > size:
                            raise RuntimeError("invalid_snapshot_file")
                        total += st.st_size
                        target_fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                                            0o600, dir_fd=dst)
                        with os.fdopen(source_fd, "rb") as reader, os.fdopen(target_fd, "wb") as writer:
                            source_fd = None
                            copied = 0
                            while True:
                                chunk = reader.read(1024 * 1024)
                                if not chunk: break
                                copied += len(chunk)
                                if copied > st.st_size: raise RuntimeError("snapshot_changed")
                                writer.write(chunk)
                            if copied != st.st_size: raise RuntimeError("snapshot_changed")
                            writer.flush()
                            os.fsync(writer.fileno())
                    finally:
                        if source_fd is not None: os.close(source_fd)

                try:
                    for name in files:
                        if name in root_files: copy_file(source, output_fd, name)
                    mongo = os.open("mongodb", flags, dir_fd=source)
                    os.mkdir("mongodb", 0o700, dir_fd=output_fd)
                    output_mongo = os.open("mongodb", flags, dir_fd=output_fd)
                    try:
                        for name in files:
                            if name.startswith("mongodb/"):
                                copy_file(mongo, output_mongo, name.removeprefix("mongodb/"))
                    finally:
                        os.close(output_mongo)
                        os.close(mongo)
                    if total != size: raise RuntimeError("snapshot_changed")
                finally:
                    os.close(source)
                os._exit(0)
            except BaseException:
                os._exit(1)
        _, status = os.waitpid(pid, 0)
        if status:
            raise RuntimeError("recovery_snapshot_failed")
    finally:
        os.close(output_fd)
    # The child can no longer mutate the snapshot and the host path stays
    # behind a root-private parent even though the bind is readable by node.
    for folder, dirs, files in os.walk(destination, topdown=False, followlinks=False):
        for name in files:
            target = Path(folder) / name
            info = target.lstat()
            if not stat.S_ISREG(info.st_mode): raise RuntimeError("recovery_snapshot_invalid")
            os.chown(target, 0, 0, follow_symlinks=False)
            os.chmod(target, 0o444, follow_symlinks=False)
        for name in dirs:
            target = Path(folder) / name
            info = target.lstat()
            if not stat.S_ISDIR(info.st_mode): raise RuntimeError("recovery_snapshot_invalid")
            os.chown(target, 0, 0, follow_symlinks=False)
            os.chmod(target, 0o555, follow_symlinks=False)
    os.chown(destination, 0, 0)
    os.chmod(destination, 0o555)


def extract_verified_source(archive, directory):
    """Extract regular files only into a fresh root-private directory."""
    seen = set()
    try:
        with tarfile.open(archive, mode="r|gz") as source:
            for entry in source:
                name = entry.name
                path = PurePosixPath(name)
                if (path.is_absolute() or ".." in path.parts or "\\" in name or "\x00" in name
                        or not (entry.isdir() or entry.isfile())):
                    raise RuntimeError("recovery_build_context_invalid")
                relative = str(path)
                if relative == "." and entry.isdir():
                    continue
                if relative in seen or len(seen) >= 1000000:
                    raise RuntimeError("recovery_build_context_invalid")
                seen.add(relative)
                # The application source inventory intentionally excludes these
                # templates/generated pages. Validate their type and path above,
                # but never materialize or use them as a Docker build input.
                if ((entry.isfile() and path.name == ".env.example") or
                        relative == "nginx-error-pages" or relative.startswith("nginx-error-pages/")):
                    continue
                target = directory.joinpath(*path.parts)
                if entry.isdir():
                    target.mkdir(mode=0o755, parents=True, exist_ok=True)
                    continue
                if entry.size < 0 or shutil.disk_usage(directory).free <= entry.size + 64 * 1024**2:
                    raise RuntimeError("recovery_build_context_invalid")
                target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
                content = source.extractfile(entry)
                if content is None:
                    raise RuntimeError("recovery_build_context_invalid")
                with content, open(target, "xb") as output:
                    shutil.copyfileobj(content, output, length=1024 * 1024)
                os.chmod(target, 0o755 if entry.mode & 0o111 else 0o644)
    except (OSError, tarfile.TarError, ValueError) as error:
        raise RuntimeError("recovery_build_context_invalid") from error
    require_safe_source(directory)


def verify_source_against_git(runtime, release, directory, sha):
    """Do not execute an archive-supplied Dockerfile/code unrelated to CI."""
    release.require(bool(release.SHA.fullmatch(sha)), "recovery_source_identity_invalid")
    raw = runtime.command("git", "-C", str(release.APP), "ls-tree", "-r", "-z", "--full-tree", sha, raw=True)
    tracked = {}
    for entry in raw.split(b"\0"):
        if not entry:
            continue
        meta, path = entry.split(b"\t", 1)
        mode, kind, digest = meta.decode("ascii").split(" ")
        if kind == "blob" and mode in ("100644", "100755"):
            tracked[os.fsdecode(path)] = (mode, digest)
    source_files = set()
    for root, _, files in os.walk(directory):
        for name in files:
            file = Path(root) / name
            relative = file.relative_to(directory).as_posix()
            source_files.add(relative)
            expected = tracked.get(relative)
            release.require(expected is not None, "recovery_source_git_mismatch")
            size = file.stat().st_size
            digest = hashlib.sha1(("blob " + str(size) + "\0").encode())
            with file.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
            release.require(digest.hexdigest() == expected[1]
                            and bool(file.stat().st_mode & 0o111) == (expected[0] == "100755"),
                            "recovery_source_git_mismatch")
    # Production images intentionally omit development files and can omit
    # Docker build inputs. The subsequent image inventory comparison proves
    # the entire backed-up source, including any missing file, after rebuilding
    # from the canonical Git tree rather than executing an archive Dockerfile.
    release.require({"package.json", "package-lock.json", "server.js", "app.js"} <= source_files,
                    "recovery_source_git_mismatch")

BASE = Path("/var/lib/quangit-release/backup-recovery")
ROOT = Path(__file__).resolve().parents[1]
def recovery_unit(root):
    current = root / "ismd5-backup-recovery.service"
    previous = root / "quangit-backup-recovery.service"
    if current.is_symlink() or previous.is_symlink() or (current.exists() and previous.exists()):
        raise RuntimeError("ambiguous_recovery_service")
    return previous if previous.is_file() else current


SYSTEMD_UNIT = recovery_unit(Path("/etc/systemd/system"))
CONTROLLER_FILES = (
    "scripts/backup-recovery-host.py", "scripts/backup-source-inventory.js",
    "scripts/ci/aws-source-release.py", "scripts/ci/production-target-compose-guard.py",
    "scripts/ci/production-compose-template.py", "scripts/release-scope.php",
    "ops/production/aws-source-compose.json",
)
JOB = re.compile(r"^[a-f0-9]{32}$")
TERMINAL = ("success", "rolled_back", "rejected")


def recovery_selection(request):
    scope, components = request.get("scope"), request.get("components")
    valid = {"code", "database", "runtime-files"}
    if scope == "partial":
        if (not isinstance(components, list) or len(components) != 2 or
                not all(isinstance(item, str) and item for item in components) or
                components[0] not in ("collection", "file", "folder")):
            raise RuntimeError("recovery_scope_invalid")
        # The pinned tool validates the exact signed target again before writes.
        selected = {"database" if components[0] == "collection" else "runtime-files"}
    elif scope == "custom":
        if (not isinstance(components, list) or not components or
                any(not isinstance(value, str) or value not in valid for value in components) or
                components != sorted(set(components))):
            raise RuntimeError("recovery_scope_invalid")
        selected = set(components)
    else:
        if components is not None or scope not in valid | {"full"}:
            raise RuntimeError("recovery_scope_invalid")
        selected = valid if scope == "full" else {scope}
    return {"code": "code" in selected, "database": "database" in selected,
            "files": "runtime-files" in selected}


def data_components(request):
    selected = recovery_selection(request)
    return [component for key, component in (("files", "runtime-files"), ("database", "database"))
            if selected[key]]


def module():
    spec = importlib.util.spec_from_file_location("backup_aws_release", ROOT / "scripts/ci/aws-source-release.py")
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value
def private(path):
    st = path.lstat()
    if path.is_symlink() or st.st_uid != 0 or st.st_mode & 0o077:
        raise RuntimeError("recovery_control_ownership")
def atomic(path, value, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, name = tempfile.mkstemp(prefix="." + path.name + ".", dir=path.parent)
    temporary = Path(name)
    try:
        with os.fdopen(fd, "w") as stream:
            os.fchmod(stream.fileno(), mode)
            json.dump(value, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    directory = os.open(path.parent, os.O_DIRECTORY)
    try: os.fsync(directory)
    finally: os.close(directory)
def volume_root(path):
    path = Path(path)
    if not path.is_absolute() or not stat.S_ISDIR(path.lstat().st_mode):
        raise RuntimeError("recovery_volume_root")
    # The app may own the mountpoint, but cannot replace any ancestor or the mountpoint.
    for parent in path.parents:
        st = parent.lstat()
        if not stat.S_ISDIR(st.st_mode) or st.st_uid != 0 or st.st_mode & 0o022:
            raise RuntimeError("recovery_volume_parent")
    return path.stat()

def confined(root, uid, gid, operation, relative="", value=None, source=None):
    """All untrusted-volume I/O runs without host credentials or host filesystem access.

    The root is a Docker named-volume mountpoint from the private host configuration.
    No app-controlled path is opened, changed or bind-mounted by the privileged parent.
    """
    if uid == 0 or gid == 0: raise RuntimeError("recovery_volume_owner")
    reader, writer = os.pipe()
    source_fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW) if source else None
    pid = os.fork()
    if pid == 0:
        try:
            os.close(reader)
            keep = sorted({writer, *([source_fd] if source_fd is not None else [])})
            limit = resource.getrlimit(resource.RLIMIT_NOFILE)[0]
            if limit == resource.RLIM_INFINITY: limit = 1048576
            first = 0
            for descriptor in keep:
                os.closerange(first, descriptor)
                first = descriptor + 1
            os.closerange(first, limit)
            os.chroot(root)
            os.chdir("/")
            os.setgroups([])
            os.setgid(gid)
            os.setuid(uid)
            # Reject links at every component, including the control directory itself.
            parts = [".control"] + relative.split("/") if relative else [".control"]
            directory = os.open("/", os.O_RDONLY | os.O_DIRECTORY)
            try:
                folders = parts if operation == "ensure" else parts[:-1]
                for name in folders:
                    if name in ("", ".", "..") or "/" in name: raise RuntimeError("invalid_control_path")
                    try: os.mkdir(name, 0o700, dir_fd=directory)
                    except FileExistsError: pass
                    following = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                    os.close(directory)
                    directory = following
                name = parts[-1]
                if name in ("", ".", ".."): raise RuntimeError("invalid_control_path")
                result = None
                if operation == "read":
                    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
                    with os.fdopen(fd, "rb") as stream:
                        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode): raise RuntimeError("invalid_control_file")
                        raw = stream.read(1048577)
                    if len(raw) > 1048576: raise RuntimeError("control_file_too_large")
                    result = json.loads(raw)
                elif operation == "list":
                    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                    try:
                        result = sorted(x for x in os.listdir(fd) if re.fullmatch(r"[a-f0-9]{32}\.json", x))
                        if len(result) > 10000: raise RuntimeError("control_queue_too_large")
                    finally: os.close(fd)
                elif operation in ("write", "copy"):
                    temporary = ".host-" + secrets.token_hex(16)
                    fd = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=directory)
                    try:
                        with os.fdopen(fd, "wb") as stream:
                            if operation == "copy":
                                with os.fdopen(source_fd, "rb") as source_stream:
                                    shutil.copyfileobj(source_stream, stream, 1048576)
                            else: stream.write(json.dumps(value).encode())
                            os.fsync(stream.fileno())
                        os.rename(temporary, name, src_dir_fd=directory, dst_dir_fd=directory)
                        os.fsync(directory)
                    finally:
                        try: os.unlink(temporary, dir_fd=directory)
                        except FileNotFoundError: pass
                elif operation != "ensure": raise RuntimeError("invalid_control_operation")
            finally: os.close(directory)
            payload = json.dumps({"ok": True, "value": result}).encode()
        except BaseException:
            payload = b'{"ok":false}'
        try:
            with os.fdopen(writer, "wb") as output: output.write(payload)
        finally: os._exit(0)
    os.close(writer)
    if source_fd is not None: os.close(source_fd)
    with os.fdopen(reader, "rb") as stream: payload = stream.read(2097153)
    _, status = os.waitpid(pid, 0)
    if status or len(payload) > 2097152: raise RuntimeError("recovery_volume_io_failed")
    response = json.loads(payload)
    if not response.get("ok"): raise RuntimeError("recovery_volume_io_failed")
    return response.get("value")

def install(expected_sha=None, expected_source=None):
    release = module()
    runtime = release.Production(release.Production("").git("rev-parse", "HEAD"))
    if expected_sha is not None:
        source = json.loads(runtime.command("php", "-r",
            'require "/www/server/app-update/verify-release-evidence.php"; echo json_encode(releaseEvidenceSource());'))
        if runtime.sha != expected_sha or source != expected_source or source["repository"] != runtime.repository:
            return False
    runtime.preflight()
    # Invoked after source activation/readiness by the existing release pipeline.
    state = json.loads(runtime.command("docker", "inspect", release.PROJECT + "-app-1"))[0]
    image = state["Image"]
    release.require(state["Config"]["Labels"].get("org.opencontainers.image.revision") == runtime.sha,
                    "recovery_install_runtime_mismatch")
    backup_mount = next(x for x in state["Mounts"] if x["Destination"] == "/app/backups")
    release.require(backup_mount["Type"] == "volume", "recovery_named_volume_required")
    volume = json.loads(runtime.command("docker", "volume", "inspect", backup_mount["Name"]))[0]
    release.require(volume["Mountpoint"] == backup_mount["Source"], "recovery_volume_identity")
    volume_root(backup_mount["Source"])
    BASE.mkdir(parents=True, exist_ok=True, mode=0o700)
    private(BASE)
    # Holding the lock only excludes a live worker, not a crashed one. Never
    # replace its controller/tool configuration while a durable job is pending.
    jobs = BASE / "jobs"
    if jobs.exists() or jobs.is_symlink():
        private(jobs)
        release.require(jobs.is_dir(), "recovery_control_ownership")
    for pointer in jobs.glob("*.json") if jobs.exists() else ():
        if not JOB.fullmatch(pointer.stem): continue
        private(pointer)
        state = json.loads(pointer.read_text())
        release.require(state.get("status") in TERMINAL, "recovery_job_requires_reconciliation")
    versions = BASE / "controllers"
    versions.mkdir(mode=0o700, exist_ok=True)
    private(versions)
    staged = Path(tempfile.mkdtemp(prefix="release-", dir=versions))
    # Do not install unchecked working-tree files, even if --install is invoked
    # outside the workflow. Every controller byte must equal the running commit.
    for relative in CONTROLLER_FILES:
        source = ROOT / relative
        release.require(source.is_file() and not source.is_symlink(), "recovery_installer_source_mismatch")
        content = source.read_bytes()
        expected = runtime.command("git", "-C", str(release.APP), "show", runtime.sha + ":" + relative, raw=True)
        release.require(content == expected, "recovery_installer_source_mismatch")
        dest = staged / relative
        dest.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        release.atomic(dest, content, 0o644 if relative.endswith("backup-source-inventory.js") else 0o600)
    controller = BASE / "controller"
    # No transaction can be in progress: --install holds the same host lock.
    active = subprocess.run(["systemctl", "is-active", "--quiet", SYSTEMD_UNIT.name])
    if active.returncode == 0:
        subprocess.run(["systemctl", "stop", SYSTEMD_UNIT.name], check=True)
    if controller.is_symlink():
        link = os.readlink(controller)
        release.require(bool(re.fullmatch(r"controllers/release-[A-Za-z0-9_-]+", link)),
                        "recovery_controller_link_invalid")
        private(BASE / link)
    elif controller.exists():
        # One-time migration of the previous directory installation. A crash
        # in this gap leaves no controller rather than a partly updated one.
        private(controller)
        os.rename(controller, BASE / ("controller-legacy-" + secrets.token_hex(8)))
    temporary_link = BASE / (".controller-" + secrets.token_hex(8))
    os.symlink("controllers/" + staged.name, temporary_link)
    try:
        os.replace(temporary_link, controller)
    finally:
        temporary_link.unlink(missing_ok=True)
    tools = json.loads(release.COMPOSE.read_text())
    tools["services"]["app"]["image"] = image
    atomic(BASE / "tools.json", tools)
    # BK18: GHCR push of recovery images is opt-in via environment. The registry
    # path is read from the release repository context when available.
    ghcr_registry = os.environ.get("ISMD5_GHCR_REGISTRY", os.environ.get("QUANGIT_GHCR_REGISTRY", ""))
    atomic(BASE / "config.json", {
        "backupRoot": backup_mount["Source"],
        "toolImage": image,
        "ghcrPush": os.environ.get("ISMD5_GHCR_PUSH", os.environ.get("QUANGIT_GHCR_PUSH", "")) == "1",
        "ghcrRegistry": ghcr_registry
    })
    unit = """[Unit]
Description=ISMD5 durable backup recovery coordinator
After=docker.service
Requires=docker.service
[Service]
Type=simple
ExecStart=/usr/bin/python3 /var/lib/quangit-release/backup-recovery/controller/scripts/backup-recovery-host.py --serve
Environment=UPDATE_GITHUB_REPOSITORY={repository}
Restart=always
RestartSec=5
UMask=0077
[Install]
WantedBy=multi-user.target
""".format(repository=runtime.repository)
    release.atomic(SYSTEMD_UNIT, unit.encode(), 0o644)
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "enable", SYSTEMD_UNIT.name], check=True)
    subprocess.run(["systemctl", "restart", SYSTEMD_UNIT.name], check=True)
    subprocess.run(["systemctl", "is-active", "--quiet", SYSTEMD_UNIT.name], check=True)
    return True


def wait_for_install_lock(lease, seconds=90):
    deadline = time.monotonic() + seconds
    while True:
        try:
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return False
            time.sleep(min(1, remaining))

class Driver:
    def __init__(self, release, config):
        self.release = release
        self.runtime = release.Production("")
        self.control = Path(config["backupRoot"]) / ".control"
        self.tool_image = config["toolImage"]
        owner = volume_root(config["backupRoot"])
        self.backup_root = Path(config["backupRoot"])
        self.volume_owner = owner
        self.volume("ensure", "jobs")
        self.job = None
        self.journal = None
        self.snapshot_job = None
        self.snapshot_id = None
        self.checkpoint_job = None
        self.checkpoint_id = None
        self.preview_at = 0
        self.preview_images = {}
        self.preview_manifest = {}
        self.preview_result = None
    def volume(self, operation, relative="", value=None, source=None):
        return confined(self.backup_root, self.volume_owner.st_uid, self.volume_owner.st_gid,
                        operation, relative, value, source)
    def snapshot_flags(self, job):
        if getattr(self, "snapshot_job", None) != job:
            return []
        backup_id = self.snapshot_id
        if not JOB.fullmatch(job) or not re.fullmatch(r"[0-9T.Z-]{10,64}", str(backup_id)):
            raise RuntimeError("recovery_snapshot_invalid")
        directory = BASE / "jobs" / job
        private(directory)
        snapshot, envelope = directory / "snapshot", directory / "request.json"
        for item, kind in ((snapshot, stat.S_ISDIR), (envelope, stat.S_ISREG)):
            info = item.lstat()
            if not kind(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o222:
                raise RuntimeError("recovery_snapshot_invalid")
        flags = ["-v", str(snapshot) + ":/run/ismd5-recovery/input:ro",
                 "-v", str(envelope) + ":/run/ismd5-recovery/request.json:ro",
                 "-e", "ISMD5_RECOVERY_SNAPSHOT_ID=" + backup_id]
        if getattr(self, "checkpoint_job", None) == job:
            checkpoint_id = self.checkpoint_id
            checkpoint = directory / "checkpoint"
            info = checkpoint.lstat()
            if (not re.fullmatch(r"[0-9T.Z-]{10,64}", str(checkpoint_id)) or checkpoint_id == backup_id
                    or not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o222):
                raise RuntimeError("recovery_checkpoint_snapshot_invalid")
            flags += ["-v", str(checkpoint) + ":/run/ismd5-recovery/checkpoint:ro",
                      "-e", "ISMD5_RECOVERY_CHECKPOINT_ID=" + checkpoint_id]
        # Verified rollback images can predate the new name. Both protocols
        # see exactly the same read-only files, never the writable backup.
        legacy = []
        for flag, value in zip(flags[::2], flags[1::2]):
            old = (value.replace(":/run/ismd5-recovery/", ":/run/quangit-recovery/")
                   if flag == "-v" else value.replace("ISMD5_RECOVERY_", "QUANGIT_RECOVERY_", 1))
            legacy.extend((flag, old))
        return flags + legacy
    def freeze_for_job(self, job, backup_id, envelope, manifest):
        if not JOB.fullmatch(job): raise RuntimeError("invalid_job")
        jobs = BASE / "jobs"
        jobs.mkdir(mode=0o700, parents=True, exist_ok=True)
        private(jobs)
        directory = jobs / job
        directory.mkdir(mode=0o700, exist_ok=False)
        private(directory)
        atomic(directory / "request.json", envelope, 0o444)
        freeze_backup(self.backup_root, self.volume_owner.st_uid, self.volume_owner.st_gid,
                      backup_id, directory / "snapshot", manifest)
        self.snapshot_job, self.snapshot_id = job, backup_id
        self.snapshot_flags(job)
        return directory
    def freeze_checkpoint(self, job, backup_id, manifest):
        if getattr(self, "snapshot_job", None) != job or backup_id == self.snapshot_id:
            raise RuntimeError("recovery_checkpoint_snapshot_invalid")
        directory = BASE / "jobs" / job
        private(directory)
        freeze_backup(self.backup_root, self.volume_owner.st_uid, self.volume_owner.st_gid,
                      backup_id, directory / "checkpoint", manifest)
        self.checkpoint_job, self.checkpoint_id = job, backup_id
        self.snapshot_flags(job)
    def cleanup_snapshot(self, job):
        if not JOB.fullmatch(job): raise RuntimeError("invalid_job")
        directory = BASE / "jobs" / job
        if directory.exists():
            private(directory)
            for name in ("snapshot", "checkpoint"):
                snapshot = directory / name
                if snapshot.is_symlink(): raise RuntimeError("recovery_snapshot_invalid")
                if snapshot.exists(): shutil.rmtree(snapshot)
        self.snapshot_job, self.snapshot_id = None, None
        self.checkpoint_job, self.checkpoint_id = None, None
    def tools(self, action, job, rollback="", components=None):
        r = self.release
        phase = [",".join(components)] if components is not None else []
        result = self.runtime.command("docker", "compose", "-p", r.PROJECT, "-f", str(BASE / "tools.json"),
            "--profile", "cutover", "run", "--rm", "--no-deps", "-T", *self.snapshot_flags(job), "app",
            "node", "scripts/backup-recovery.js", action, job, rollback, *phase, timeout=1800)
        # Application logging may precede the single JSON result; never copy logs to journals.
        prefix = "BACKUP_RECOVERY_RESULT "
        messages = [line[len(prefix):] for line in result.splitlines() if line.startswith(prefix)]
        if len(messages) != 1: raise RuntimeError("recovery_result_missing")
        return json.loads(messages[0])
    @staticmethod
    def supported_protocol(value):
        return (isinstance(value, dict)
                and set(value) == {"protocol", "version", "frozenInput", "frozenCheckpoint", "databaseRestorePolicy"}
                and value.get("protocol") in ("ismd5-backup-recovery", "quangit-backup-recovery")
                and type(value.get("version")) is int and value["version"] == 4
                and value.get("frozenInput") is True and value.get("frozenCheckpoint") is True
                and value.get("databaseRestorePolicy") == "preserve-live-task-center-v1")
    def ensure_tool_protocol(self, job):
        try:
            value = self.tools("protocol", job)
        except Exception as error:
            raise RuntimeError("recovery_tool_protocol_unsupported") from error
        if not self.supported_protocol(value):
            raise RuntimeError("recovery_tool_protocol_unsupported")
    def application_protocol(self, image, *, timeout=120, action="protocol"):
        """Do not activate code that cannot honor or disclose this boundary.

        Only after identity/inventory validation, probe the exact immutable image
        without network, secrets or volumes. The selected app and the pinned
        coordinator tool are separate images and must both support the policy.
        """
        try:
            result = self.runtime.command("docker", "run", "--rm", "--network", "none", "--read-only",
                "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "256m",
                "--pids-limit", "128", image, "node", "scripts/backup-recovery.js", action, timeout=timeout)
            prefix = "BACKUP_RECOVERY_RESULT "
            messages = [line[len(prefix):] for line in result.splitlines() if line.startswith(prefix)]
            value = json.loads(messages[0]) if len(messages) == 1 else None
        except Exception as error:
            raise RuntimeError("recovery_target_protocol_unsupported") from error
        if not isinstance(value, dict):
            raise RuntimeError("recovery_target_protocol_unsupported")
        return value

    def ensure_application_protocol(self, image):
        if not self.supported_protocol(self.application_protocol(image)):
            raise RuntimeError("recovery_target_protocol_unsupported")

    def ensure_dispatch_policy(self, job, *images):
        # The selected tool writes the marker. Both the application and its
        # fallback must understand the hold before any database can be rewound.
        expected = {"dispatchPolicy": "review-before-dispatch-v1"}
        try:
            if self.tools("dispatch-policy", job) != expected:
                raise RuntimeError()
            for image in dict.fromkeys(images):
                if self.application_protocol(image, action="dispatch-policy") != expected:
                    raise RuntimeError()
        except Exception as error:
            raise RuntimeError("recovery_target_protocol_unsupported") from error

    def release_changes(self, current, target):
        r = self.release
        if not r.SHA.fullmatch(current) or not r.SHA.fullmatch(target):
            return None
        counts = {"source": 0, "configuration": 0, "migration": 0, "image": 0}
        if current == target:
            return counts
        try:
            names = self.runtime.command("git", "-C", str(r.APP), "diff", "--no-ext-diff", "--no-renames",
                                         "--name-only", "-z", current, target, "--", raw=True, timeout=8)
        except Exception:
            return None
        if len(names) > 2 * 1024**2 or (names and not names.endswith(b"\0")):
            return None
        for name in names.split(b"\0")[:-1]:
            if name.startswith(b"migrations/"):
                category = "migration"
            elif name.startswith((b"Dockerfile", b".dockerignore", b"docker-compose", b"deploy/")):
                category = "image"
            elif name.startswith((b"config/", b".env.example")) or name in (b"package.json", b"package-lock.json"):
                category = "configuration"
            else:
                category = "source"
            counts[category] += 1
        return counts

    def heartbeat(self):
        now = time.time()
        value = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))}
        value["dispatchPolicy"] = "review-before-dispatch-v1"
        if now - self.preview_at >= 45:
            self.preview_at = now
            try:
                self.preview_result = self.preview(value["at"])
            except Exception:
                self.preview_result = None
        if self.preview_result:
            value["preview"] = self.preview_result
        self.volume("write", "host.json", value)

    def preview(self, checked_at):
        # Advisory read-only facts from the host. Cutover repeats all
        # validations against the approved, frozen inputs.
        r = self.release
        active_file = r.STATE / "state.json"
        private(active_file)
        active = json.loads(active_file.read_text())
        sha = active.get("sha", "")
        r.require(active.get("state") == "active" and r.SHA.fullmatch(sha)
                  and self.runtime.git("rev-parse", "HEAD") == sha, "recovery_preview_release_unknown")
        reserve = 512 * 1024**2
        docker_root = Path("/var/lib/docker")
        if docker_root.exists() and BASE.stat().st_dev == docker_root.stat().st_dev:
            reserve = 8 * 1024**3
        available = max(0, shutil.disk_usage(BASE).free - reserve)
        candidates = [active]
        for pointer in sorted(r.STATE.glob("*/state.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:12]:
            private(pointer)
            record = json.loads(pointer.read_text())
            if (record.get("state") == "active" and r.SHA.fullmatch(record.get("sha", ""))
                    and record["sha"] not in {item["sha"] for item in candidates} and not record.get("editor")):
                candidates.append(record)
            if len(candidates) == 3:
                break
        releases = []
        for record in candidates:
            target, image = record["sha"], record.get("image")
            status = "unknown"
            if isinstance(image, str) and r.IMAGE.fullmatch(image):
                info = self.image_info(image)
                if info is None:
                    status = "pruned"
                elif (info.get("Config", {}).get("Labels") or {}).get("org.opencontainers.image.revision") == target:
                    status, retry_at = self.preview_images.get(image, ("unknown", 0))
                    if time.time() >= retry_at:
                        try:
                            protocol = self.application_protocol(image, timeout=12)
                            status = "compatible" if self.supported_protocol(protocol) else "unsupported"
                            retry_at = time.time() + 3600
                        except RuntimeError:
                            # A failed docker run can also be a transient host issue.
                            # Retry on a later heartbeat and leave the cutover gate intact.
                            status, retry_at = "unknown", time.time() + 60
                        self.preview_images[image] = (status, retry_at)
            manifest = self.preview_manifest.get(target)
            if manifest is None:
                try:
                    manifest = self.migration_manifest(target)
                    if len(manifest) > 30000:
                        manifest = None
                except Exception:
                    manifest = None
                if manifest is not None:
                    self.preview_manifest[target] = manifest
            releases.append({"sha": target, "image": status, "migrations": manifest,
                             "changes": self.release_changes(sha, target)})
        self.preview_images = {key: self.preview_images[key] for key in [item.get("image") for item in candidates]
                               if key in self.preview_images}
        self.preview_manifest = {item["sha"]: self.preview_manifest[item["sha"]] for item in candidates
                                 if item["sha"] in self.preview_manifest}
        return {"releaseSha": sha, "at": checked_at, "snapshotAvailable": available, "releases": releases}

    def mark(self, job, *, phase=None, **patch):
        previous = (self.job.get("status"), self.job.get("step"), self.job.get("error"))
        self.job.update(patch)
        self.job["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        current = (self.job.get("status"), self.job.get("step"), self.job.get("error"))
        if phase or current != previous:
            timeline = self.job.get("timeline", [])
            step = phase or self.job.get("step")
            if step:
                event = {"seq": timeline[-1]["seq"] + 1 if timeline else 1, "phase": step,
                         "at": self.job["updatedAt"]}
                if patch.get("error"):
                    event["error"] = patch["error"]
                self.job["timeline"] = [*timeline[-31:], event]
        atomic(BASE / "jobs" / (job + ".json"), self.job)
        # The app reads this sanitized mirror; it is never trusted as a recovery instruction.
        self.volume("write", "jobs/" + job + ".json", self.job)
    def image_info(self, image):
        """Inspect an immutable image, distinguishing pruning from daemon errors.

        Production.command intentionally hides Docker stderr. Only treat an
        inspect failure as an absent image when a subsequent full local image
        inventory succeeds and independently confirms the ID is absent.
        """
        r = self.release
        r.require(isinstance(image, str) and bool(r.IMAGE.fullmatch(image)), "recovery_image_invalid")
        try:
            data = self.runtime.command("docker", "image", "inspect", image)
        except r.Blocked as error:
            if str(error) not in ("command_failed:docker", "docker_image_inspect_failed"):
                raise
            lines = self.runtime.command("docker", "image", "ls", "--all", "--quiet", "--no-trunc").splitlines()
            r.require(all(r.IMAGE.fullmatch(line) for line in lines), "recovery_image_inventory_invalid")
            if image not in lines:
                return None
            raise
        data = json.loads(data)
        r.require(isinstance(data, list) and len(data) == 1 and data[0].get("Id") == image,
                  "recovery_image_identity")
        return data[0]

    def trusted_image(self, sha):
        r = self.release
        recorded = False
        for pointer in sorted(r.STATE.glob("*/state.json")):
            private(pointer)
            record = json.loads(pointer.read_text())
            if record.get("sha") == sha and record.get("state") == "active":
                recorded = True
                image = record["image"]
                info = self.image_info(image)
                if info is None:
                    # Another successful record for this SHA may still exist.
                    continue
                labels = info["Config"].get("Labels") or {}
                r.require(labels.get("org.opencontainers.image.revision") == sha
                    and re.fullmatch(r"https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}",
                                    labels.get("org.opencontainers.image.source") or ""),
                    "recovery_image_identity")
                return image
        raise RuntimeError("previously_deployed_image_pruned" if recorded else "previously_deployed_image_required")
    def verified_snapshot_source(self, job, backup_id, expected_source_sha256):
        r = self.release
        r.require(getattr(self, "snapshot_job", None) == job and self.snapshot_id == backup_id,
                  "recovery_snapshot_required")
        self.snapshot_flags(job)
        archive = BASE / "jobs" / job / "snapshot" / "source.tar.gz"
        st = archive.lstat()
        r.require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and not (st.st_mode & 0o222)
                  and bool(re.fullmatch(r"[a-f0-9]{64}", str(expected_source_sha256))),
                  "recovery_source_checksum_mismatch")
        checksum = hashlib.sha256()
        with archive.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                checksum.update(chunk)
        r.require(checksum.hexdigest() == expected_source_sha256, "recovery_source_checksum_mismatch")
        return archive

    def build_from_source(self, job, target_sha, backup_id, expected_source_sha256):
        """Rebuild only a verified backup whose source matches the CI-tested Git object."""
        r, runtime = self.release, self.runtime
        archive = self.verified_snapshot_source(job, backup_id, expected_source_sha256)
        with tempfile.TemporaryDirectory(prefix="recovery-build-", dir=BASE) as workspace:
            backed_up = Path(workspace) / "backed-up-source"
            directory = Path(workspace) / "canonical-source"
            backed_up.mkdir(mode=0o700)
            directory.mkdir(mode=0o700)
            extract_verified_source(archive, backed_up)
            # Never execute an archive-supplied Dockerfile. First match the
            # backed-up source to the independently CI-verified Git commit,
            # then reproduce the normal release's canonical build context.
            verify_source_against_git(runtime, r, backed_up, target_sha)
            canonical = Path(workspace) / "canonical.tar"
            runtime.command("git", "-C", str(r.APP), "archive", "--format=tar",
                            "--output=" + str(canonical), target_sha)
            runtime.command("tar", "-xf", str(canonical), "-C", str(directory), timeout=600)
            tag = "ismd5-recovery:" + target_sha
            runtime.command("docker", "build",
                            "--build-arg", "RELEASE_SHA=" + target_sha,
                            "--label", "org.opencontainers.image.revision=" + target_sha,
                            "--label", "org.opencontainers.image.source=https://github.com/" + runtime.repository,
                            "--label", "io.ismd5.recovery=true",
                            "-t", tag, str(directory), timeout=1800, visible=True)
            info = json.loads(runtime.command("docker", "image", "inspect", tag))[0]
            labels = info["Config"].get("Labels") or {}
            env = dict(item.split("=", 1) for item in info["Config"]["Env"])
            r.require(labels.get("org.opencontainers.image.revision") == target_sha, "recovery_image_identity")
            r.require(labels.get("org.opencontainers.image.source") == "https://github.com/" + runtime.repository,
                      "recovery_image_identity")
            r.require(env.get("RELEASE_SHA") == target_sha, "recovery_image_identity")
            r.require(info["Config"].get("User") == "node", "built_image_must_be_nonroot")
            r.require(info.get("Architecture") == "amd64" and info.get("Os") == "linux", "built_platform_mismatch")
            image = info["Id"]
            r.require(bool(r.IMAGE.fullmatch(image)), "recovery_image_invalid")
            runtime.command("docker", "run", "--rm", "--network", "none", "--read-only",
                            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                            "--memory", "512m", image, "npm", "run", "check:deploy", timeout=120)
            # Do not publish a recovery tag before the independent backup/image
            # inventory comparison in prepare() has passed.
            self.rebuilt_image = (target_sha, tag, image)
            return image

    def push_recovery_image(self, job, sha, tag, image):
        """BK18: push a built recovery image to GHCR (best-effort).

        When GHCR push is configured (config.json ``ghcrPush`` true and a
        registry path is available), the built image is retagged and pushed so
        the recovery image is durable off-host. A push failure is recorded in
        the job diagnostics but never blocks the local restore, since the
        image is already present on this host.
        """
        config = json.loads((BASE / "config.json").read_text())
        if not config.get("ghcrPush"):
            return
        registry = config.get("ghcrRegistry")
        if not registry:
            return
        try:
            r = self.release
            remote = registry + "/" + r.PROJECT + "-recovery:" + sha
            self.runtime.command("docker", "tag", tag, remote, timeout=60)
            self.runtime.command("docker", "push", remote, timeout=1800, visible=True)
            self.journal_note(job, "ghcr_pushed", remote)
        except Exception as error:
            # Best-effort: record but do not fail the restore.
            self.journal_note(job, "ghcr_push_failed", error_code(error))

    def journal_note(self, job, key, value):
        """Record a sanitized recovery note in the job journal (best-effort)."""
        try:
            directory = BASE / "jobs" / job
            if not directory.is_dir():
                return
            notes_path = directory / "notes.json"
            notes = json.loads(notes_path.read_text()) if notes_path.is_file() else {}
            notes[key] = value
            atomic(notes_path, notes)
        except OSError:
            pass

    def resolve_image(self, job, target_sha, backup_id, expected_source_sha256, provenance_trusted):
        """Reuse a recorded image, or rebuild only a genuinely pruned record."""
        try:
            return self.trusted_image(target_sha)
        except RuntimeError as error:
            if str(error) != "previously_deployed_image_pruned":
                raise
            self.release.require(provenance_trusted is True, "recovery_source_provenance_required")
            return self.build_from_source(job, target_sha, backup_id, expected_source_sha256)

    def preflight_tool_image(self):
        """Repair a pruned tool image before running even the inspect tool.

        Both root-private files must name the same immutable image before any
        Compose command. If interrupted between writes, the next preflight
        reconciles them again while holding the shared deployment lock.
        """
        r = self.release
        config_file, tools_file = BASE / "config.json", BASE / "tools.json"
        private(config_file)
        private(tools_file)
        config = json.loads(config_file.read_text())
        tools = json.loads(tools_file.read_text())
        # config.json is the root-owned authority. A previous write may have
        # committed before a crash while this long-lived process had the old ID.
        image = config.get("toolImage")
        r.require(isinstance(image, str) and bool(r.IMAGE.fullmatch(image)), "recovery_tool_configuration_invalid")
        app = tools.get("services", {}).get("app")
        r.require(isinstance(app, dict), "recovery_tool_configuration_invalid")
        if self.image_info(image) is None:
            try:
                states = json.loads(self.runtime.command("docker", "inspect", r.PROJECT + "-app-1"))
                r.require(isinstance(states, list) and len(states) == 1, "recovery_tool_image_missing")
                state = states[0]
                image = state["Image"]
                info = self.image_info(image)
                current = self.runtime.git("rev-parse", "HEAD")
                labels = (info or {}).get("Config", {}).get("Labels") or {}
                container_labels = state.get("Config", {}).get("Labels") or {}
                env = dict(item.split("=", 1) for item in state.get("Config", {}).get("Env", []) if "=" in item)
                pointer = r.STATE / "state.json"
                private(pointer)
                deployed = json.loads(pointer.read_text())
                r.require(deployed.get("state") == "active" and deployed.get("sha") == current
                          and deployed.get("image") == image and not deployed.get("editor"),
                          "recovery_tool_image_missing")
                r.require(info is not None and state.get("State", {}).get("Running") is True
                          and r.SHA.fullmatch(current) and env.get("RELEASE_SHA") == current
                          and labels.get("org.opencontainers.image.revision") == current
                          and container_labels.get("org.opencontainers.image.revision") == current
                          and re.fullmatch(r"https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}",
                                           labels.get("org.opencontainers.image.source") or ""),
                          "recovery_tool_image_missing")
            except (OSError, KeyError, ValueError, TypeError) as error:
                raise RuntimeError("recovery_tool_image_missing") from error
        if app.get("image") != image:
            app["image"] = image
            atomic(tools_file, tools)
        if config.get("toolImage") != image:
            config["toolImage"] = image
            atomic(config_file, config)
        self.tool_image = image

    def prepare(self, job):
        r, runtime = self.release, self.runtime
        self.rebuilt_image = None
        self.job = {}
        queued = self.volume("read", "jobs/" + job + ".json")
        r.require(isinstance(queued, dict) and queued.get("status") == "queued", "recovery_job_invalid")
        self.job = {key: queued[key] for key in ("backupId", "scope", "components", "createdAt") if key in queued}
        # Record preflight before copying anything so an interruption cannot
        # leave an untracked private snapshot or silently replay the request.
        self.mark(job, status="preflight", progress=0, step="preflight")
        # An older retained/repaired image may not implement immutable input
        # and checkpoint semantics. Never run recovery through it silently.
        self.preflight_tool_image()
        self.ensure_tool_protocol(job)
        result = self.tools("inspect", job)
        request = result["request"]
        age = time.time() - datetime.datetime.fromisoformat(request["createdAt"].replace("Z", "+00:00")).timestamp()
        r.require(0 <= age < 900,
                  "recovery_request_expired")
        current = runtime.git("rev-parse", "HEAD")
        r.require(request.get("currentSha") == current, "approved_current_release_changed")
        selected = recovery_selection(request)
        # Old app images can still enqueue requests, but they did not show or
        # bind the new database boundary. Never execute those approvals under
        # changed semantics, even when the pinned tool itself is current.
        policy = "preserve-live-task-center-v1" if selected["database"] else None
        dispatch = "review-before-dispatch-v1" if selected["database"] else None
        def bind_plan(value):
            plan = value["plan"]
            r.require(plan.get("backupId") == request.get("backupId") and plan.get("scope") == request.get("scope")
                      and plan.get("components") == request.get("components")
                      and request.get("databaseRestorePolicy") == policy
                      and plan.get("databaseRestorePolicy") == policy
                      and request.get("dispatchPolicy") == dispatch
                      and plan.get("dispatchPolicy") == dispatch
                      and plan.get("digest") == request.get("digest")
                      and bool(re.fullmatch(r"[a-f0-9]{64}", str(request.get("digest", ""))))
                      and (plan.get("target") or {}).get("release", {}).get("releaseSha") == request.get("targetSha"),
                      "backup_changed")
        bind_plan(result)
        runtime.sha = current
        # All live Compose/data/ownership checks remain mandatory. Main drift blocks a restore.
        runtime.preflight()
        runtime.recheck()
        target = request["targetSha"]
        r.require(bool(r.SHA.fullmatch(target)) and (selected["code"] or target == current),
                  "recovery_source_identity_invalid")
        # Use the active profile's historical evidence for this recovery.
        data_at = result["plan"].get("dataAt")
        if isinstance(data_at, str) and re.fullmatch(r"[0-9TZ.:-]{20,32}", data_at):
            self.job["dataAt"] = data_at
        self.mark(job, phase="release_evidence", progress=2, targetSha=target)
        runtime.command("php", str(r.HOST_UPDATE / "verify-release-ci.php"), target, "--backup-recovery")
        runtime.git("merge-base", "--is-ancestor", target, current)
        runtime.git("diff", "--quiet", target, current, "--", "docker-compose.yml", "deploy/mongo-init.js")

        # Copy untrusted volume bytes without host privileges. From here until
        # cutover every tool uses only the root-owned read-only snapshot and the
        # original authenticated request, not mutable app-owned files.
        self.mark(job, phase="backup_integrity", progress=4)
        directory = self.freeze_for_job(job, request["backupId"], result["envelope"], result.get("snapshot"))
        frozen = self.tools("inspect", job)
        r.require(frozen.get("request") == request and frozen.get("envelope") == result["envelope"]
                  and frozen.get("snapshot") == result.get("snapshot"), "backup_changed")
        bind_plan(frozen)
        r.require(self.tools("verify-snapshot", job).get("verified") is True, "recovery_verification_failed")
        frozen = self.tools("inspect", job)
        r.require(frozen.get("request") == request and frozen.get("envelope") == result["envelope"], "backup_changed")
        bind_plan(frozen)
        plan = frozen["plan"]
        self.mark(job, phase="target_image", progress=7)
        if selected["code"]:
            # The compressed source checksum and verified source inventory are
            # distinct and must never be substituted for each other.
            image = self.resolve_image(job, target, request["backupId"], plan.get("sourceArchiveSha256", ""),
                                       plan.get("provenanceTrusted"))
            probe = ROOT / "scripts/backup-source-inventory.js"
            output = runtime.command("docker", "run", "--rm", "--network", "none", "--read-only",
                "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "256m",
                "-v", str(probe) + ":/tmp/backup-source-inventory.js:ro", image,
                "node", "/tmp/backup-source-inventory.js", timeout=300)
            inventory = json.loads(output)
            expected = plan["verification"]["result"]["sourceArchive"]["sha256"]
            r.require(bool(re.fullmatch(r"[a-f0-9]{64}", str(expected)))
                      and inventory.get("sha256") == expected, "backup_source_image_mismatch")
        else:
            # Data/files-only restores must retain the actual current code image.
            image = runtime.states["app"]["Image"]
            r.require(all(runtime.states[name]["Image"] == image for name in r.APPLICATION),
                      "recovery_current_image_mismatch")
            info = self.image_info(image)
            labels = (info or {}).get("Config", {}).get("Labels") or {}
            r.require(info is not None and labels.get("org.opencontainers.image.revision") == current,
                      "recovery_current_image_mismatch")
        # Checking only the pinned recovery tool is insufficient: an older
        # activated app may hide the warning and use pre-boundary restore code.
        # This gate applies even when code is retained rather than selected.
        self.ensure_application_protocol(image)
        if selected["database"]:
            self.ensure_dispatch_policy(job, image, runtime.states["app"]["Image"])
        self.check_migration_compat(job, current, "live")
        if selected["database"]:
            self.check_migration_compat(job, target, "backup")
        elif target != current:
            self.check_migration_compat(job, target, "live")
        # A lengthy snapshot/verification/build must not invalidate the earlier
        # main, Fleet, Compose or runtime check before the transaction begins.
        runtime.recheck()
        old_compose = json.loads(r.COMPOSE.read_text())
        runtime.lease = "backup-recovery-" + job
        atomic(directory / "compose.before.json", old_compose)
        self.journal = {"job": job, "current": current, "target": target, "image": image,
                        "oldImages": {name: runtime.states[name]["Image"] for name in r.APPLICATION},
                        "applicationMounts": {name: runtime.states[name]["Mounts"] for name in r.APPLICATION},
                        "dataIds": {name: runtime.states[name]["Id"] for name in r.DATA},
                        "scope": request["scope"], "components": request.get("components"),
                        "databaseRestore": selected["database"], "backupId": request["backupId"],
                        "startedComponents": []}
        atomic(directory / "journal.json", self.journal)
        # Publication is best-effort, but only after the complete source/image
        # inventory and migration preflight pass. The job directory now exists
        # so a successful or failed push can be recorded in its diagnostics.
        if self.rebuilt_image:
            self.push_recovery_image(job, *self.rebuilt_image)
            # Registry publication may take a long time. Recheck the main,
            # Fleet, Compose and runtime fence immediately before isolation.
            runtime.recheck()
        self.mark(job, status="running", progress=10, step="isolation", targetSha=target)
        return self.journal
    def transition(self, job, journal):
        r, runtime = self.release, self.runtime
        atomic(r.STATE / "state.json", {"state": "backup_recovery_required", "sha": journal["current"],
                                      "recoveryJob": job, "recoveryRuntimeSha": journal["target"]})
        self.tools("maintenance", job)
        runtime.fleet("begin")
        runtime.compose("stop", "vps-manager", "app")
        stopped_at = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds")
        # Live migration state may have changed while the app was running.
        # Recheck after draining/stopping, still before any restore writes.
        self.check_migration_compat(job, journal["current"], "live")
        if journal["databaseRestore"]:
            self.check_migration_compat(job, journal["target"], "backup")
        elif journal["target"] != journal["current"]:
            self.check_migration_compat(job, journal["target"], "live")
        self.mark(job, phase="checkpoint", progress=20, writesStoppedAt=stopped_at)
        self.capture_source(job, journal["oldImages"]["app"])
        checkpoint = self.tools("checkpoint", job, journal["current"])
        rollback_id, digest = checkpoint.get("rollbackId"), checkpoint.get("digest")
        r.require(bool(re.fullmatch(r"[0-9T.Z-]{10,64}", str(rollback_id)))
                  and bool(re.fullmatch(r"[a-f0-9]{64}", str(digest))), "checkpoint_invalid")
        # The safety checkpoint must not remain mutable in the application
        # volume while apply or its automatic rollback is running.
        self.freeze_checkpoint(job, rollback_id, checkpoint.get("snapshot"))
        verified = self.tools("verify-checkpoint", job, rollback_id)
        r.require(verified.get("verified") is True and verified.get("digest") == digest
                  and verified.get("snapshot") == checkpoint.get("snapshot"), "checkpoint_invalid")
        journal["rollbackId"], journal["rollbackDigest"] = rollback_id, digest
        atomic(BASE / "jobs" / job / "journal.json", journal)
        self.mark(job, rollbackId=rollback_id)
        self.mark(job, status="applying", progress=35, step="database_and_files")
        for component in data_components(journal):
            # Persist each phase before launching it. After a crash, rescue
            # restores only phases that could have reached a live writer.
            started = [*journal["startedComponents"], component]
            atomic(BASE / "jobs" / job / "journal.json", {**journal, "startedComponents": started})
            journal["startedComponents"] = started
            self.mark(job, phase=component, progress=35 if component == "database" else 50)
            try:
                self.tools("apply", job, rollback_id, [component])
            except Exception as error:
                self.mark(job, phase=component, error=error_code(error))
                raise
        self.mark(job, progress=65, step="code")
        runtime.checkout(journal["target"])
        runtime.activate_compose(journal["image"])
        self.migrations(journal["target"])
        self.mark(job, phase="restart_services", progress=75)
        runtime.start("app")
        runtime.ready("app", journal["target"])
        runtime.start("vps-manager")
        runtime.ready("vps-manager", journal["target"])
        self.mark(job, phase="readiness", progress=90)
        self.verify_application(journal, journal["target"], {name: journal["image"] for name in r.APPLICATION})
        self.unchanged_data(journal)
        runtime.smoke(journal["target"])
        self.finish_fleet()
        # The durable AWS release pointer must reflect the actual active source after recovery.
        atomic(r.STATE / "state.json", {"state": "active", "sha": journal["target"],
            "image": journal["image"], "recoveryJob": job})
        self.mark(job, status="success", progress=100, step="complete", maintenance=True)
    def finish_fleet(self):
        self.runtime.command("php", str(self.release.FLEET), "--release", "end", "backup-recovery", timeout=120)
    def capture_source(self, job, image):
        directory = BASE / "jobs" / job / "source"
        directory.mkdir(mode=0o700, exist_ok=False)
        os.chown(directory, self.volume_owner.st_uid, self.volume_owner.st_gid)
        exclusions = ("backups", "node_modules", ".git", ".env*", "public/uploads", "public/custom",
                      "addon-data", "locales/runtime", "nginx-error-pages")
        self.runtime.command("docker", "run", "--rm", "--network", "none", "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "256m",
            "-v", str(directory) + ":/checkpoint", image, "tar", "-czf", "/checkpoint/" + job + ".tar.gz",
            *("--exclude=" + value for value in exclusions), "-C", "/app", ".", timeout=300)
        archive = directory / (job + ".tar.gz")
        self.volume("copy", "source/" + job + ".tar.gz", source=archive)
        archive.unlink()
        directory.rmdir()

    def migrations(self, sha):
        r = self.release
        entries = []
        import hashlib
        for file in self.runtime.git("ls-tree", "-r", "--name-only", sha, "migrations").splitlines():
            name = Path(file).stem
            if re.fullmatch(r"\d{8}[_-][a-zA-Z0-9_-]+", name) and file.endswith(".js"):
                raw = self.runtime.command("git", "-C", str(r.APP), "show", sha + ":" + file, raw=True)
                entries.append(name + " " + hashlib.sha256(raw).hexdigest())
        target = BASE / "migrations.target"
        target.write_text("\n".join(entries) + "\n")
        os.chmod(target, 0o644)
        self.runtime.command("docker", "compose", "-p", r.PROJECT, "-f", str(BASE / "tools.json"),
            "--profile", "cutover", "run", "--rm", "--no-deps", "-T", "-v",
            str(target) + ":/tmp/migrations.target:ro", "app", "node",
            "scripts/check-migration-rollback.js", "/tmp/migrations.target", timeout=120)

    def migration_manifest(self, sha):
        """Build the migration manifest for a target sha (shared by BK14/BK15)."""
        import hashlib
        entries = []
        for file in self.runtime.git("ls-tree", "-r", "--name-only", sha, "migrations").splitlines():
            name = Path(file).stem
            if re.fullmatch(r"\d{8}[_-][a-zA-Z0-9_-]+", name) and file.endswith(".js"):
                raw = self.runtime.command("git", "-C", str(self.release.APP), "show", sha + ":" + file, raw=True)
                entries.append(name + " " + hashlib.sha256(raw).hexdigest())
        return "\n".join(entries) + "\n"

    def check_migration_compat(self, job, target, mode):
        """Compare target Git migrations with live or frozen-backup records."""
        r = self.release
        r.require(mode in ("live", "backup"), "migration_check_mode_invalid")
        target_file = BASE / "jobs" / job / "migrations.restore.target"
        r.atomic(target_file, self.migration_manifest(target).encode(), 0o644)
        output = self.runtime.command("docker", "compose", "-p", r.PROJECT, "-f", str(BASE / "tools.json"),
            "--profile", "cutover", "run", "--rm", "--no-deps", "-T", *self.snapshot_flags(job), "-v",
            str(target_file) + ":/tmp/migrations.restore.target:ro", "app", "node",
            "scripts/check-migration-restore.js", "/tmp/migrations.restore.target", mode, job, "--json", timeout=120)
        prefix = "MIGRATION_RESTORE_RESULT "
        messages = [line[len(prefix):] for line in output.splitlines() if line.startswith(prefix)]
        r.require(len(messages) == 1, "migration_check_failed")
        try:
            result = json.loads(messages[0])
        except (TypeError, ValueError) as error:
            raise RuntimeError("migration_check_failed") from error
        allowed = {"migration_schema_newer_than_source", "migration_checksum_drift", "migration_recovery_required",
                   "migration_records_invalid", "migration_pending", "migration_check_failed",
                   "migration_manifest_invalid", "migration_manifest_duplicate", "backup_changed",
                   "recovery_snapshot_required"}
        reason = result.get("reason") if isinstance(result, dict) else None
        r.require(isinstance(result, dict) and result.get("compatible") is True,
                  reason if reason in allowed else "migration_check_failed")
    def verify_application(self, journal, sha, images):
        r = self.release
        for name, image in images.items():
            state = json.loads(self.runtime.command("docker", "inspect", r.PROJECT + "-" + name + "-1"))[0]
            env = dict(item.split("=", 1) for item in state["Config"]["Env"])
            r.require(state["Image"] == image and env.get("RELEASE_SHA") == sha, "recovery_runtime_identity")
            r.require(sorted(state["Mounts"], key=lambda item: item["Destination"]) ==
                      sorted(journal["applicationMounts"][name], key=lambda item: item["Destination"]),
                      "recovery_application_mounts_changed")

    def unchanged_data(self, journal):
        for name, identity in journal["dataIds"].items():
            state = json.loads(self.runtime.command("docker", "inspect", self.release.PROJECT + "-" + name + "-1"))[0]
            self.release.require(state["Id"] == identity, "recovery_data_container_changed")
    def verify_rollback_context(self, job, journal):
        """A rescue must never overwrite an unrelated later deployment."""
        r, runtime = self.release, self.runtime
        r.require(journal.get("job") == job and bool(r.SHA.fullmatch(str(journal.get("current", ""))))
                  and bool(r.SHA.fullmatch(str(journal.get("target", ""))))
                  and bool(r.IMAGE.fullmatch(str(journal.get("image", ""))))
                  and set(journal.get("oldImages", {})) == set(r.APPLICATION)
                  and all(r.IMAGE.fullmatch(str(value)) for value in journal.get("oldImages", {}).values())
                  and set(journal.get("applicationMounts", {})) == set(r.APPLICATION)
                  and set(journal.get("dataIds", {})) == set(r.DATA), "recovery_journal_invalid")
        pointer = r.STATE / "state.json"
        private(pointer)
        state = json.loads(pointer.read_text())
        current, target = journal["current"], journal["target"]
        fenced = state.get("state") == "backup_recovery_required" and state.get("sha") == current
        completed = (state.get("state") == "active" and
                     ((state.get("sha") == current and state.get("image") == journal["oldImages"]["app"]) or
                      (state.get("sha") == target and state.get("image") == journal["image"])))
        r.require(state.get("recoveryJob") == job and (fenced or completed), "recovery_fence_mismatch")
        r.require(runtime.git("rev-parse", "HEAD") in (current, target), "recovery_checkout_changed")
        private(BASE / "jobs" / job)
        before_file = BASE / "jobs" / job / "compose.before.json"
        private(before_file)
        before = json.loads(before_file.read_text())
        compose_info = r.COMPOSE.lstat()
        r.require(stat.S_ISREG(compose_info.st_mode) and compose_info.st_uid == 0
                  and not (compose_info.st_mode & 0o022), "recovery_compose_untrusted")
        actual = json.loads(r.COMPOSE.read_text())
        r.require(actual in (before, r.candidate(before, journal["image"])), "recovery_compose_changed")
        self.unchanged_data(journal)
        for name in r.APPLICATION:
            container = json.loads(runtime.command("docker", "inspect", r.PROJECT + "-" + name + "-1"))[0]
            env = dict(item.split("=", 1) for item in container["Config"]["Env"] if "=" in item)
            allowed = ((journal["oldImages"][name], current), (journal["image"], target))
            r.require((container["Image"], env.get("RELEASE_SHA")) in allowed, "recovery_runtime_changed")
            r.require(sorted(container["Mounts"], key=lambda item: item["Destination"]) ==
                      sorted(journal["applicationMounts"][name], key=lambda item: item["Destination"]),
                      "recovery_application_mounts_changed")
    def rollback(self, job, journal):
        r, runtime = self.release, self.runtime
        self.verify_rollback_context(job, journal)
        approved = data_components(journal)
        # Pre-phase journals can only be rescued conservatively. New journals
        # track an ordered prefix of approved data phases.
        started = journal.get("startedComponents", approved if journal.get("rollbackId") else [])
        r.require(isinstance(started, list) and started == approved[:len(started)]
                  and (not started or journal.get("rollbackId")), "recovery_journal_invalid")
        # A failure can occur after the success pointer was written but before
        # the job mirror completed. Re-establish the deployment fence before
        # stopping or restoring anything, so another release cannot race rescue.
        atomic(r.STATE / "state.json", {"state": "backup_recovery_required", "sha": journal["current"],
                                      "recoveryJob": job, "recoveryRuntimeSha": journal["current"]})
        self.mark(job, status="rolling_back", step="rollback")
        runtime.compose("stop", "vps-manager", "app")
        if started:
            # Reopen both root-owned inputs after a coordinator crash. The
            # app-writable original checkpoint is never rollback authority.
            self.snapshot_job, self.snapshot_id = job, journal["backupId"]
            self.checkpoint_job, self.checkpoint_id = job, journal["rollbackId"]
            r.require(bool(re.fullmatch(r"[a-f0-9]{64}", str(journal.get("rollbackDigest", "")))),
                      "recovery_checkpoint_snapshot_invalid")
            self.snapshot_flags(job)
            verified = self.tools("verify-checkpoint", job, journal["rollbackId"])
            r.require(verified.get("verified") is True and verified.get("digest") == journal["rollbackDigest"],
                      "checkpoint_invalid")
            self.tools("rollback", job, journal["rollbackId"], started)
            for component in started:
                phase = "rollback_runtime_files" if component == "runtime-files" else "rollback_database"
                self.mark(job, phase=phase)
        runtime.checkout(journal["current"])
        r.atomic(r.COMPOSE, (BASE / "jobs" / job / "compose.before.json").read_bytes())
        self.migrations(journal["current"])
        self.mark(job, phase="rollback_restart")
        runtime.start("app")
        runtime.ready("app", journal["current"])
        runtime.start("vps-manager")
        runtime.ready("vps-manager", journal["current"])
        self.mark(job, phase="rollback_readiness")
        self.verify_application(journal, journal["current"], journal["oldImages"])
        self.unchanged_data(journal)
        self.finish_fleet()
        atomic(r.STATE / "state.json", {"state": "active", "sha": journal["current"],
            "image": journal["oldImages"]["app"], "recoveryJob": job})
        self.mark(job, status="rolled_back", progress=100, step="rollback_complete", maintenance=True)
def execute(driver, job):
    journal = None
    try:
        journal = driver.prepare(job)
        driver.transition(job, journal)
    except Exception as error:
        code = error_code(error)
        # Record a sanitized diagnostic (step + code, never raw subprocess text)
        # for incident review without leaking private config into jobs. The
        # write is best-effort: a diagnostics-store failure must never mask the
        # original recovery failure or rollback.
        current_step = getattr(driver, "job", None)
        timeline = current_step.get("timeline", []) if isinstance(current_step, dict) else []
        step = timeline[-1]["phase"] if timeline else (current_step or {}).get("step", "preflight")
        diagnostic = {"code": code, "step": step}
        try:
            if journal:
                try:
                    driver.rollback(job, journal)
                except Exception as rollback_error:
                    diagnostic["rollback"] = error_code(rollback_error)
                    driver.mark(job, status="recovery_required", step="manual_recovery", error=code)
            else:
                diagnostic["step"] = step
                driver.mark(job, status="rejected", step="preflight", phase=step, error=code)
        finally:
            try:
                atomic(BASE / "jobs" / job / "diagnostics.json", diagnostic)
                # Also mirror to the app-readable volume so the UI (BK6) can
                # display the sanitized diagnostics without host filesystem access.
                driver.volume("write", "jobs/" + job + ".diagnostics.json", diagnostic)
            except Exception:
                # The volume mirror may fail with a confinement/JSON error, not
                # only an OSError. Diagnostics are best-effort and must never
                # replace the original failure or the recovery-fence outcome.
                pass
    finally:
        # Retain the snapshot when manual recovery is required. Only a durable
        # terminal host record authorizes deleting this private copy.
        try:
            pointer = BASE / "jobs" / (job + ".json")
            private(pointer)
            if json.loads(pointer.read_text()).get("status") in TERMINAL:
                driver.cleanup_snapshot(job)
        except (OSError, ValueError, RuntimeError, AttributeError):
            pass

def reconcile_jobs(driver, release):
    """Reconcile durable host records while holding the shared deployment lock."""
    jobs = BASE / "jobs"
    if jobs.exists() or jobs.is_symlink():
        private(jobs)
        if not jobs.is_dir(): raise RuntimeError("recovery_control_ownership")
    pointers = list(jobs.glob("*.json")) if jobs.exists() else []
    source_state = None
    source_pointer = release.STATE / "state.json"
    if source_pointer.exists() or source_pointer.is_symlink():
        private(source_pointer)
        source_state = json.loads(source_pointer.read_text())
    unfinished = []
    for pointer in pointers:
        if not JOB.fullmatch(pointer.stem): continue
        private(pointer)
        state = json.loads(pointer.read_text())
        if state.get("status") in TERMINAL:
            if any((jobs / pointer.stem / name).exists() for name in ("snapshot", "checkpoint")):
                driver.cleanup_snapshot(pointer.stem)
            # A crash or volume-I/O failure can occur after the private mark
            # but before its public mirror. Repair it; never replay its queue.
            try:
                if driver.volume("read", "jobs/" + pointer.name) != state:
                    driver.volume("write", "jobs/" + pointer.name, state)
            except (OSError, RuntimeError, ValueError):
                pass
            continue
        # The fence is atomically written before maintenance or stopped
        # writers. A durable preflight/interrupted-isolation job with a
        # different active pointer provably never entered that transaction.
        if (state.get("step") in ("preflight", "isolation") and isinstance(source_state, dict)
                and source_state.get("state") in ("active", "rolled_back")
                and source_state.get("recoveryJob") != pointer.stem):
            driver.job = state
            driver.mark(pointer.stem, status="rejected", progress=100, step="preflight",
                        error="recovery_interrupted_before_isolation")
            driver.cleanup_snapshot(pointer.stem)
        else:
            unfinished.append(pointer)
    return unfinished


def rescue_job(driver, job):
    if not JOB.fullmatch(job): raise RuntimeError("invalid_job")
    pointer = BASE / "jobs" / (job + ".json")
    private(pointer)
    driver.job = json.loads(pointer.read_text())
    if driver.job.get("status") in TERMINAL: raise RuntimeError("recovery_job_already_finished")
    journal_file = BASE / "jobs" / job / "journal.json"
    private(journal_file)
    journal = json.loads(journal_file.read_text())
    driver.preflight_tool_image()
    driver.ensure_tool_protocol(job)
    # rollback itself validates the durable fence, Compose, data containers and
    # frozen checkpoint before touching any running application.
    driver.rollback(job, journal)
    driver.cleanup_snapshot(job)


def next_queued_job(driver):
    for name in driver.volume("list", "jobs"):
        if not re.fullmatch(r"[a-f0-9]{32}\.json", name): continue
        pointer = BASE / "jobs" / name
        if pointer.exists() or pointer.is_symlink():
            # The root-private record is authoritative even if the
            # app-writable mirror still says queued after a crash.
            continue
        try: queued = driver.volume("read", "jobs/" + name)
        except (RuntimeError, ValueError): continue
        if isinstance(queued, dict) and queued.get("status") == "queued":
            return name[:-5]
    return None


def serve(recover=None):
    os.umask(0o077)
    private(BASE / "config.json")
    config = json.loads((BASE / "config.json").read_text())
    release = module()
    driver = Driver(release, config)
    while True:
        driver.heartbeat()
        fd = os.open("/tmp/quangit-deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "r+") as lease:
            if os.fstat(lease.fileno()).st_uid != 0:
                raise RuntimeError("deployment_lock_owner")
            try:
                fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                if recover: raise RuntimeError("deployment_busy")
                time.sleep(5)
                continue
            # Never replay an interrupted mutation. A pre-fence interruption
            # can be rejected safely; a fenced transaction needs host rescue.
            unfinished = reconcile_jobs(driver, release)
            if recover:
                rescue_job(driver, recover)
                return
            if unfinished:
                for pointer in unfinished:
                    job = pointer.stem
                    driver.job = json.loads(pointer.read_text())
                    driver.mark(job, status="recovery_required", step="manual_recovery")
            else:
                job = next_queued_job(driver)
                if job: execute(driver, job)
        time.sleep(5)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--expected-release")
    parser.add_argument("--expected-source")
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--recover")
    options = parser.parse_args()
    if os.geteuid() != 0: raise RuntimeError("root_required")
    if options.install:
        if bool(options.expected_release) != bool(options.expected_source):
            parser.error("--expected-release and --expected-source must be used together")
        expected_source = json.loads(options.expected_source) if options.expected_source else None
        fd = os.open("/tmp/quangit-deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "r+") as lease:
            if os.fstat(lease.fileno()).st_uid != 0: raise RuntimeError("deployment_lock_owner")
            if not wait_for_install_lock(lease):
                print("recovery_coordinator_lock_timeout")
                raise SystemExit(75)
            if not install(options.expected_release, expected_source):
                print("recovery_coordinator_release_changed")
                raise SystemExit(76)
    elif options.serve or options.recover: serve(options.recover)
    else: parser.error("choose --install, --serve or --recover")
