"""Read metadata for fixed, local roots. Never read file contents or return file names."""
import hashlib
import json
import os
import re
import stat
import sys
import time

GROUPS = ("backup", "mongodb", "files", "logs", "cache", "docker")
LOCAL_FS = {"ext2", "ext3", "ext4", "xfs", "btrfs", "f2fs", "zfs"}
OPEN_DIR = os.O_RDONLY | os.O_CLOEXEC | os.O_DIRECTORY | os.O_NOFOLLOW
MAX_DISKS = 8
MAX_ENTRIES = 250_000
MAX_SECONDS = 3.5


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:24]


def local_mounts():
    # Also remember bind mounts on the same device. Do not walk a different mount.
    mounts = {}
    with open("/proc/self/mountinfo", encoding="utf8", errors="surrogateescape") as stream:
        for i, line in enumerate(stream):
            if i >= 8192:
                raise ValueError("mount_limit")
            meta, info = line.split(" - ", 1)
            fields = meta.split()
            path = re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), fields[4])
            mounts[path] = (fields[0], info.split()[0], fields[3])
    return mounts


def roots_for(volumes):
    roots = {
        "/www/backup/app-updates": "backup",
        "/var/lib/mongodb": "mongodb",
        "/var/log": "logs",
        "/www/wwwlogs": "logs",
        "/var/cache": "cache",
        "/var/lib/docker/buildkit": "cache",
        "/var/lib/docker": "docker",
        "/var/lib/containerd": "docker",
    }
    if not isinstance(volumes, dict) or len(volumes) > 128:
        raise ValueError("volume_limit")
    for name, group in sorted(volumes.items()):
        if group not in ("files", "mongodb", "backup") or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,254}", name):
            raise ValueError("invalid_volume")
        roots["/var/lib/docker/volumes/" + name + "/_data"] = group
    return sorted(roots.items(), key=lambda pair: (GROUPS.index(pair[1]), pair[0]))


def open_root(path, mounts):
    # Resolve even the intermediate components relative to an open directory.
    fd = os.open("/", OPEN_DIR)
    prefix = ""
    mount = "/"
    try:
        if mounts["/"][1] not in LOCAL_FS:
            raise ValueError("unsupported_mount")
        for part in path.split("/")[1:]:
            if not part:
                continue
            if part in (".", ".."):
                raise ValueError("bad_component")
            prefix += "/" + part
            if prefix in mounts:
                mount = prefix
                if mounts[mount][1] not in LOCAL_FS or mounts[mount][2] != "/":
                    raise ValueError("unsupported_mount")
            child = os.open(part, OPEN_DIR, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd, mount
    except BaseException:
        os.close(fd)
        raise


def collect(roots, mounts, *, limit=MAX_ENTRIES, seconds=MAX_SECONDS):
    start = time.monotonic()
    end = start + seconds
    disks, seen, failures = {}, set(), set()
    entries = 0
    explicit = {path for path, _ in roots}
    excluded = set(mounts) | explicit | {"/var/lib/docker/volumes"}
    scope = digest(roots)

    def disk_for(fd, mount):
        dev = os.fstat(fd).st_dev
        if dev not in disks:
            if len(disks) >= MAX_DISKS:
                raise ValueError("disk_limit")
            v = os.fstatvfs(fd)
            key = digest([dev, getattr(v, "f_fsid", 0), mounts[mount], v.f_blocks, v.f_frsize])
            disks[dev] = dict(id=key, root=mount == "/", capacity=v.f_blocks * v.f_frsize,
                              free=v.f_bavail * v.f_frsize, used=(v.f_blocks-v.f_bfree) * v.f_frsize,
                              groups={}, sources=[])
        return dev, disks[dev]

    def walk(fd, path, dev, row, depth=0):
        nonlocal entries
        if depth > 48:
            raise ValueError("depth_limit")
        with os.scandir(fd) as stream:
            for entry in stream:
                if entries >= limit or time.monotonic() >= end:
                    raise TimeoutError()
                entries += 1
                child = path + "/" + entry.name
                if child in excluded:
                    # Merged Docker views duplicate layers already accounted for.
                    if child in mounts and child not in explicit and mounts[child][1] != "overlay":
                        row["partial"] = True
                    continue
                try:
                    st = entry.stat(follow_symlinks=False)
                    if st.st_dev != dev:
                        row["partial"] = True
                        continue
                    if stat.S_ISDIR(st.st_mode):
                        sub = os.open(entry.name, OPEN_DIR, dir_fd=fd)
                        try:
                            current = os.fstat(sub)
                            if (current.st_dev, current.st_ino) != (dev, st.st_ino):
                                row["partial"] = True
                                continue
                            walk(sub, child, dev, row, depth+1)
                        finally:
                            os.close(sub)
                    elif stat.S_ISREG(st.st_mode):
                        if st.st_nlink > 1:
                            ident = (dev, st.st_ino)
                            if ident in seen:
                                continue
                            seen.add(ident)
                        row["allocated"] += st.st_blocks * 512
                        row["logical"] += st.st_size
                except TimeoutError:
                    raise
                except (OSError, ValueError):
                    row["partial"] = True

    fd, mount = open_root("/", mounts)
    try:
        disk_for(fd, mount)
    finally:
        os.close(fd)
    for path, group in roots:
        try:
            fd, mount = open_root(path, mounts)
        except FileNotFoundError:
            if path.startswith("/var/lib/docker/volumes/"):
                failures.add(group)
            continue
        except (OSError, ValueError):
            failures.add(group)
            continue
        try:
            dev, disk = disk_for(fd, mount)
            disk["sources"].append(path)
            row = disk["groups"].setdefault(group, dict(allocated=0, logical=0, partial=False))
            if entries >= limit or time.monotonic() >= end:
                row["partial"] = True
            else:
                try:
                    walk(fd, path, dev, row)
                except (OSError, ValueError):
                    row["partial"] = True
        except (OSError, ValueError):
            failures.add(group)
        finally:
            os.close(fd)
    for disk in disks.values():
        disk["scope"] = digest([scope, disk.pop("sources"), sorted(failures)])
        groups = disk["groups"]
        for key in failures:
            if key in groups:
                groups[key]["partial"] = True
        residual = disk["used"] - sum(row["allocated"] for row in groups.values())
        disk["partial"] = bool(failures) or residual < 0 or any(row["partial"] for row in groups.values())
        disk["other"] = residual if residual >= 0 else None
        if residual < 0:
            for row in groups.values():
                row["partial"] = True
    return dict(disks=list(disks.values()), missing=sorted(failures), entries=entries,
                durationMs=round(1000*(time.monotonic()-start)))


if __name__ == "__main__":
    os.nice(12)
    print(json.dumps(collect(roots_for(json.loads(sys.argv[1])), local_mounts()), separators=(",", ":")))
