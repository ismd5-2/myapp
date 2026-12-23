"""Report deslop-please changes without executing either revision's source."""
import collections
import hashlib
import io
import json
import os
from pathlib import Path
import re
import resource
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

URL = ("https://github.com/deterministic-machines/deslop-please/releases/download/v0.3.0/"
       "deslop-please-x86_64-unknown-linux-musl-v0.3.0.tar.gz")
DIGEST = "e14473cc75c707dbfb277cecebc336ba88de27412dfc534da69b24513ac98676"
EXTENSIONS = (".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx", ".mts", ".cts")
SKIP = {"node_modules", "dist", "build", "out", ".next", ".nuxt", ".turbo", "coverage", ".git"}
MIB = 1024 * 1024


def git(*args, data=None):
    return subprocess.run(["git", *args], input=data, capture_output=True, check=True, timeout=10).stdout


def inventory(revision):
    groups = collections.defaultdict(dict)
    for entry in git("ls-tree", "-rlz", revision).split(b"\0"):
        if not entry:
            continue
        header, raw = entry.split(b"\t", 1)
        mode, _, oid, size = header.split()
        name = raw.decode("utf-8")
        # Do not follow symlinks, submodules or paths through the checkout.
        if mode not in (b"100644", b"100755") or not name.endswith(EXTENSIONS):
            continue
        if name.startswith(("android/", "public/plugins/", "public/default/plugins/")):
            continue
        if Path(name).is_absolute() or ".." in Path(name).parts:
            raise ValueError("invalid path")
        if SKIP.intersection(Path(name).parts):
            continue
        group = "tests" if name.startswith("test/") else "backend"
        if name.startswith(("public/", "admin-assets/", "examples/")):
            group = "ui"
        groups[group][name] = (oid, int(size))
    return groups


def materialize(folder, files):
    if sum(size for _, size in files.values()) > 96 * MIB:
        raise ValueError("input limit")
    objects = io.BytesIO(git("cat-file", "--batch", data=b"".join(oid + b"\n" for oid, _ in files.values())))
    for name, (oid, size) in files.items():
        if objects.readline().split() != [oid, b"blob", str(size).encode()]:
            raise ValueError("unexpected Git object")
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(objects.read(size))
        if objects.read(1) != b"\n":
            raise ValueError("incomplete Git object")


def install(directory):
    with urllib.request.urlopen(URL, timeout=10) as response:
        archive = response.read(8 * MIB)
    if hashlib.sha256(archive).hexdigest() != DIGEST:
        raise ValueError("release checksum")
    binary = directory / "deslop-please"
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as package:
        binary.write_bytes(package.extractfile("deslop-please").read())
    binary.chmod(0o700)
    return binary


def limits():
    resource.setrlimit(resource.RLIMIT_AS, (1400 * MIB, 1400 * MIB))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def parse(result):
    if result.returncode not in (0, 1):
        raise RuntimeError("scanner failed")
    payload = json.loads(result.stdout)
    rows = payload["diagnostics"]
    if not isinstance(rows, list) or payload["count"] != len(rows) or payload["ok"] != (len(rows) == 0):
        raise ValueError("invalid diagnostics")
    if result.returncode != int(bool(rows)):
        raise ValueError("inconsistent exit code")
    findings = {}
    occurrences = collections.Counter()
    for row in rows:
        # Coordinates change when unrelated lines move. Directory diagnostics
        # can have no source location and use the directory itself as the key.
        key = (row["lint"], row["file"] or "", row["key"])
        occurrences[key] += 1
        findings[(*key, occurrences[key])] = row["line"]
    return findings


def scan(binary, files, parent, deadline):
    if not files:
        return {}
    # Same folder basename on both sides keeps workspace-derived keys stable.
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        root = Path(tmp) / "source"
        materialize(root, files)
        # The TS frontend requires a manifest, even with --lang ts. Keep the
        # package identity fixed and never import project config or scripts.
        (root / "package.json").write_text('{"name":"source","private":true}\n', encoding="utf-8")
        result = subprocess.run([binary, "--json", "--lang", "ts"], cwd=root,
                                env={"RAYON_NUM_THREADS": "1", "MALLOC_ARENA_MAX": "2"},
                                stdin=subprocess.DEVNULL, capture_output=True, preexec_fn=limits,
                                timeout=min(30, max(1, deadline - time.monotonic())))
        return parse(result)


def report(group, before, after):
    new = sorted(after.keys() - before.keys())
    print(f"deslop {group} | base={len(before)} head={len(after)} new={len(new)} "
          f"removed={len(before.keys() - after.keys())}", flush=True)
    for item in new[:12]:
        lint, file, key, _ = item
        # Never copy source snippets or untrusted control characters to Actions.
        label = re.sub(r"[^a-zA-Z0-9_./+@ -]", "_", f"{lint} {file or key}")[:190]
        line = after[item]
        suffix = f" line {line}" if type(line) is int else ""
        print(f"::warning title=deslop-please ({group})::{label}{suffix}")
    if len(new) > 12:
        print(f"deslop {group} | {len(new) - 12} further new findings omitted")


def run(base, head):
    if not all(re.fullmatch("[a-f0-9]{40}", sha) for sha in (base, head)):
        raise ValueError("expected full commit IDs")
    ancestor = git("merge-base", base, head).decode().strip()
    old, new = inventory(ancestor), inventory(head)
    groups = sorted(group for group in old.keys() | new.keys() if old[group] != new[group])
    if not groups:
        print("deslop | no eligible source changes")
        return
    print(f"deslop-please 0.3.0 | advisory {ancestor}..{head}", flush=True)
    deadline = time.monotonic() + 85
    with tempfile.TemporaryDirectory() as tmp:
        binary = install(Path(tmp))
        for group in groups:
            try:
                before = scan(binary, old[group], tmp, deadline)
                after = scan(binary, new[group], tmp, deadline)
                report(group, before, after)
            except Exception as error:
                print(f"::warning::deslop {group} incomplete ({type(error).__name__})")


if __name__ == "__main__":
    try:
        run(*sys.argv[1:])
    except Exception as error:
        print(f"::warning::deslop unavailable ({type(error).__name__})")
        sys.exit(2)
