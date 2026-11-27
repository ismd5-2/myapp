"""Shared host boundaries for the two offline LDR QEMU entry points."""
from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import pwd
import signal
import stat
import subprocess

LIFE = Path("/var/lib/quangit-ci-admission/lifecycle")
VM = Path("/var/lib/quangit-ci-admission/vm")
UNITS = ("quangit-ci-admission.service", "quangit-ci-admission-vm.service",
         "quangit-ci-admission-queue-worker.service")
SERIAL_LIMIT = 8 * 1024**2
ROOT_UID = 0


def check(ok, code):
    if not ok:
        raise ValueError(code)


def trusted_directory(path, mode_mask, owners=None):
    path = Path(path)
    info = path.lstat()
    owners = {ROOT_UID} if owners is None else owners
    check(path.is_absolute() and path.resolve() == path and stat.S_ISDIR(info.st_mode)
          and info.st_uid in owners and not info.st_mode & mode_mask, "ldr_host_directory")
    return path


def require_idle(life, vm):
    check({p.name for p in life.iterdir()} == {"lock"}
          and not os.path.lexists(vm / "disk.qcow2")
          and not os.path.lexists(vm / "lifecycle-seed.img"), "ldr_host_lifecycle_busy")
    for unit in UNITS:
        result = subprocess.run(["systemctl", "show", unit, "-p", "LoadState", "-p", "ActiveState",
                                 "-p", "MainPID", "-p", "ControlPID"], check=True, capture_output=True,
                                text=True, timeout=10)
        lines = result.stdout.splitlines()
        check(len(lines) == 4 and all("=" in line for line in lines), "ldr_host_unit_unknown")
        state = dict(line.split("=", 1) for line in lines)
        check(set(state) == {"LoadState", "ActiveState", "MainPID", "ControlPID"}
              and (state["LoadState"], state["ActiveState"]) in {
                  ("not-found", "inactive"), ("loaded", "inactive"), ("loaded", "failed")}
              and state["MainPID"] == state["ControlPID"] == "0", "ldr_host_unit_busy")


@contextmanager
def lifecycle_slot(life=None, vm=None):
    life = trusted_directory(LIFE if life is None else life, 0o077)
    vm = VM if vm is None else Path(vm)
    trusted_directory(life.parent, 0o022)
    check(vm.parent == life.parent, "ldr_host_layout")
    owners = {ROOT_UID}
    try:
        owners.add(pwd.getpwnam("qit-ci-admission").pw_uid)
    except KeyError:
        pass
    vm = trusted_directory(vm, 0o077, owners)
    fd = os.open(life / "lock", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        check(stat.S_ISREG(info.st_mode) and info.st_uid == ROOT_UID and info.st_nlink == 1
              and not info.st_mode & 0o077, "ldr_host_lock_invalid")
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)

        def verify():
            current = (life / "lock").lstat()
            check((current.st_dev, current.st_ino) == (info.st_dev, info.st_ino), "ldr_host_lock_changed")
            require_idle(life, vm)

        verify()
        yield verify
    finally:
        os.close(fd)


@contextmanager
def file_fd(directory, name, owners):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    try:
        info = os.fstat(fd)
        check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid in owners
              and not info.st_mode & 0o022, "ldr_host_unsafe_file")
        yield fd, info
    finally:
        os.close(fd)


def read_evidence(work, name, limit=SERIAL_LIMIT):
    root = os.open(work, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        with file_fd(root, name, {ROOT_UID}) as (fd, info):
            check(0 < info.st_size <= limit, "ldr_host_evidence_size")
            with os.fdopen(os.dup(fd), "rb") as stream:
                data = stream.read(info.st_size + 1)
            check(len(data) == info.st_size, "ldr_host_evidence_changed")
            return data
    finally:
        os.close(root)


def qemu_uid_in_use(uid):
    for entry in Path("/proc").iterdir():
        if entry.name.isdigit():
            try:
                if entry.stat().st_uid == uid:
                    return True
            except (FileNotFoundError, ProcessLookupError):
                continue
    return False


def cleanup_workspace(work, read_only, serial_names, uid=None):
    root = os.open(work, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        props = os.fstat(root)
        check(props.st_uid == ROOT_UID, "ldr_host_workspace_owner")
        os.fchown(root, ROOT_UID, 0)
        os.fchmod(root, 0o700)
        if uid is not None:
            check(not qemu_uid_in_use(uid), "ldr_host_uid_still_running")
        for name in (*read_only, "disk.qcow2", *serial_names):
            try:
                with file_fd(root, name, {ROOT_UID} if uid is None else {ROOT_UID, uid}) as (fd, _):
                    if name in ("base.qcow2", "disk.qcow2"):
                        os.unlink(name, dir_fd=root)
                    else:
                        os.fchown(fd, ROOT_UID, 0)
                        os.fchmod(fd, 0o600)
            except FileNotFoundError:
                continue
    finally:
        os.close(root)


def run_guest(work, uid, kvm, command, seconds, read_only, serial_names, check_launch):
    """QEMU only gets traversal and exactly the pre-created writable files."""
    root = os.open(work, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(root)
        check(info.st_uid == ROOT_UID and stat.S_IMODE(info.st_mode) == 0o700, "ldr_host_workspace_owner")
        for name in serial_names:
            fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=root)
            os.close(fd)
        for name in (*read_only, "disk.qcow2", *serial_names):
            with file_fd(root, name, {ROOT_UID}) as (fd, _):
                if name in read_only:
                    os.fchown(fd, ROOT_UID, uid)
                    os.fchmod(fd, 0o440)
                else:
                    os.fchown(fd, uid, uid)
                    os.fchmod(fd, 0o600)
        os.fchown(root, ROOT_UID, uid)
        os.fchmod(root, 0o710)
        check_launch()
        check(not qemu_uid_in_use(uid), "ldr_probe_uid_in_use")
        proc = subprocess.Popen(["setpriv", "--reuid", str(uid), "--regid", str(uid), "--groups", str(kvm),
                                 "--no-new-privs", "--", *command],
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                start_new_session=True, env={"PATH": "/usr/bin:/bin", "HOME": "/nonexistent", "LANG": "C"})
        try:
            return proc.wait(timeout=seconds)
        finally:
            if proc.poll() is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                proc.wait(timeout=15)
    finally:
        os.close(root)
        cleanup_workspace(work, read_only, serial_names, uid)


def interrupted(_signum, _frame):
    raise InterruptedError("ldr_guest_interrupted")
