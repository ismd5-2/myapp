"""Install and maintain one local Soketi sidecar. Never run code from the app volume."""
from __future__ import annotations

import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

BASE = Path("/var/lib/quangit-pusher")
HOME = BASE / "host"
CONFIG = Path("/etc/quangit-pusher.json")
UNITS = Path("/etc/systemd/system")
HERE = Path(__file__).resolve().parent
PROJECT = "quangit-pusher"
CONTAINER = PROJECT + "-soketi-1"
DIGEST = re.compile(r"sha256:[a-f0-9]{64}")
ACTIONS = {"start", "stop", "status", "upgrade", "rollback"}
PORT = 26401


class HostConflict(ValueError):
    """Fixed messages that contain no environment or credential data."""


def require(ok, message):
    if not ok:
        raise HostConflict(message)


def settings():
    if not os.path.lexists(CONFIG):
        return {}
    info = CONFIG.lstat()
    require(stat.S_ISREG(info.st_mode) and not info.st_uid and not info.st_mode & 0o077
            and info.st_size < 16384, "configuration must be root-only")
    value = json.loads(CONFIG.read_text())
    require(isinstance(value, dict), "invalid configuration")
    return value


def valid_host(host):
    require(isinstance(host, str) and len(host) <= 253 and
            re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host),
            "invalid Pusher hostname")
    return host


def hostname(domain):
    options = settings()
    if options.get("enabled") is False:
        return None
    default = "rt.localhost" if re.fullmatch(r"[0-9.]+", domain) else "rt." + domain
    host = valid_host(options.get("host", default))
    require(host != domain, "use a separate Pusher hostname")
    return host


def run(*args, timeout=25):
    env = {"PATH": "/usr/local/sbin:/usr/sbin:/usr/local/bin:/usr/bin:/sbin:/bin", "HOME": "/root",
           "LANG": "C", "DEBIAN_FRONTEND": "noninteractive"}
    proc = subprocess.run(args, capture_output=True, stdin=subprocess.DEVNULL, env=env,
                          check=True, timeout=timeout, cwd="/")
    return proc.stdout.decode(errors="replace").strip()


def docker(*args, **options):
    return run("docker", "--host=unix:///var/run/docker.sock", *args, **options)


def atomic(path, data, mode=0o600):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as out:
            os.fchmod(fd, mode)
            out.write(data)
            out.flush()
            os.fsync(fd)
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def save(path, value):
    atomic(path, json.dumps(value, sort_keys=True).encode())


def private_dir(path):
    path.mkdir(exist_ok=True, mode=0o700)
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and not info.st_uid and not info.st_mode & 0o022
            and path.resolve() == path, "unsafe Pusher directory")


def owner(project, host, offline):
    require(re.fullmatch(r"(?:ismd5|quangit)-(?:standalone|[a-f0-9]{12})", project), "invalid project")
    return {"project": project, "host": valid_host(host), "offline": bool(offline)}


def operator_dir(site):
    return BASE / site["project"] / "operator"


def current_app(site):
    project = site["project"]
    cid = docker("ps", "-q", "--no-trunc", "--filter", "label=com.docker.compose.project=" + project,
                 "--filter", "label=com.docker.compose.service=app", "--filter", "health=healthy")
    require(re.fullmatch("[a-f0-9]{64}", cid), "waiting for one healthy app")
    app = json.loads(docker("inspect", cid))[0]
    image = app["Image"]
    env = app["Config"]["Env"]
    mounts = {m["Destination"]: m for m in app["Mounts"]}
    volume = project + "_realtime_control"
    control = mounts.get("/run/realtime", {})
    ops = mounts.get("/run/realtime-ops", {})
    require(DIGEST.fullmatch(image) and app["Config"]["Labels"].get("pro.quangit.pusher") == "1"
            and "REALTIME_APPS_HOST=" + site["host"] in env and "QRT_MANAGED=1" in env
            and control.get("Name") == volume and control.get("RW")
            and ops.get("Source") == str(operator_dir(site)) and ops.get("RW") is False,
            "app identity or socket mounts differ")
    return image


def engine_spec(site, image):
    require(DIGEST.fullmatch(image), "invalid local image ID")
    volume = site["project"] + "_realtime_control"
    return {"name": PROJECT, "volumes": {"control": {"external": True, "name": volume}},
            "services": {"soketi": {
                "image": "quangit-pusher:" + image.split(":")[1],
                "labels": {"pro.quangit.pusher.owner": site["project"]},
                "pull_policy": "never", "init": True, "user": "1000:1000",
                "entrypoint": ["node", "/opt/quangit-soketi/server.js"],
                "working_dir": "/opt/quangit-soketi", "command": [],
                "read_only": True, "cap_drop": ["ALL"], "security_opt": ["no-new-privileges:true"],
                "restart": "unless-stopped", "pids_limit": 80, "mem_limit": "192m", "cpus": 0.5,
                "ports": [f"127.0.0.1:{PORT}:6001"],
                "volumes": ["control:/run/realtime:ro"],
                "logging": {"driver": "json-file", "options": {"max-size": "5m", "max-file": "2"}},
                "healthcheck": {"test": ["CMD", "node", "-e",
                    "fetch('http://127.0.0.1:6001/ready',{signal:AbortSignal.timeout(2000)})"
                    ".then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],
                    "interval": "10s", "timeout": "4s", "start_period": "20s", "retries": 3}
            }}}


def existing(site):
    ids = docker("ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project=" + PROJECT)
    if not ids:
        return None
    require(re.fullmatch("[a-f0-9]{64}", ids), "ambiguous engine project")
    info = json.loads(docker("inspect", ids))[0]
    labels = info["Config"]["Labels"]
    require(info["Name"] == "/" + CONTAINER and labels.get("pro.quangit.pusher.owner") == site["project"]
            and labels.get("com.docker.compose.service") == "soketi", "foreign sidecar")
    return info


def check_engine(site, image):
    info = existing(site)
    require(info and info["Image"] == image and info["State"]["Health"]["Status"] == "healthy",
            "engine is not healthy")
    run("curl", "--noproxy", "*", "-fsS", "--max-time", "4", f"http://127.0.0.1:{PORT}/ready")


def switch(site, image):
    spec = engine_spec(site, image)
    tag = spec["services"]["soketi"]["image"]
    docker("tag", image, tag)
    require(docker("image", "inspect", "--format", "{{.Id}}", tag) == image, "local image mismatch")
    save(HOME / "engine.json", spec)
    args = ["compose", "-p", PROJECT, "-f", str(HOME / "engine.json")]
    docker(*args, "up", "--no-build", "--pull", "never", "--force-recreate", "-d",
           "--wait", "--wait-timeout", "36", "soketi", timeout=52)
    check_engine(site, image)


def reconcile(site, action):
    state_file = HOME / "state.json"
    state = json.loads(state_file.read_text()) if state_file.exists() else {}
    old = state.get("current")
    if action == "sync" and state.get("stopped"):
        return "stopped"
    running = existing(site)
    if action == "stop":
        if running:
            docker("stop", running["Id"])
        (operator_dir(site) / "ready").unlink(missing_ok=True)
        state["stopped"] = True
        save(state_file, state)
        return "stopped"
    if action == "status":
        check_engine(site, old)
        return "healthy"
    target = current_app(site)
    wanted = target
    if action == "rollback":
        wanted = state.get("previous")
        require(wanted, "no previous engine")
    elif action != "upgrade" and state.get("hold") == target:
        wanted = old
    if action == "sync" and state.get("failed") == target and state.get("retry", 0) > time.time():
        wanted = old
        require(wanted, "retry scheduled")
    if running and running["Image"] == wanted and running["State"].get("Health", {}).get("Status") == "healthy":
        check_engine(site, wanted)
    else:
        try:
            switch(site, wanted)
        except Exception:
            state.update(failed=target, retry=int(time.time()) + 900)
            save(state_file, state)
            if old and wanted != old:
                switch(site, old)
            raise
    if action == "rollback":
        state["hold"] = target
    elif wanted == target:
        for key in ("hold", "failed", "retry"):
            state.pop(key, None)
    state.update(current=wanted, stopped=False)
    expired = state.get("previous")
    if old and old != wanted:
        state["previous"] = old
    save(state_file, state)
    # Unpin only our superseded tag. Never prune the host or remove by image ID.
    if expired and expired not in (wanted, state.get("previous")) and DIGEST.fullmatch(expired):
        tag = "quangit-pusher:" + expired.split(":")[1]
        with contextlib.suppress(subprocess.SubprocessError):
            if docker("image", "inspect", "--format", "{{.Id}}", tag) == expired:
                docker("image", "rm", tag)
    return "healthy"


@contextlib.contextmanager
def lock(name):
    with (HOME / name).open("a") as fd:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def operate(site, action):
    require(action in ACTIONS | {"sync"}, "unrecognized action")
    with lock("engine.lock"):
        return reconcile(site, action)


def sync(site):
    status = operate(site, "sync")
    with lock("ingress.lock"):
        sys.path.insert(0, str(HERE))
        import pusher_ingress
        ready = operator_dir(site) / "ready"
        try:
            ingress = pusher_ingress.ensure(site, settings(), HOME, operator_dir(site), run, atomic)
            return status if status == "stopped" else ingress
        finally:
            if status == "stopped" or (ready.exists() and not pusher_ingress.recent(ready, 900)):
                ready.unlink(missing_ok=True)


def serve(site):
    path = operator_dir(site) / "control.sock"
    if path.is_socket():
        path.unlink()
    with socket.socket(socket.AF_UNIX) as listener:
        listener.bind(str(path))
        os.chown(path, 0, 1000)
        os.chmod(path, 0o660)
        listener.listen(4)
        while True:
            conn, _ = listener.accept()
            with conn:
                try:
                    conn.settimeout(3)
                    with conn.makefile("rb") as stream:
                        line = stream.readline(16)
                    require(line.endswith(b"\n"), "framing")
                    command = line[:-1].decode("ascii")
                    require(command in ACTIONS, "unrecognized action")
                    operate(site, command)
                    if command in {"start", "upgrade", "rollback"}:
                        with contextlib.suppress(subprocess.SubprocessError, OSError):
                            run("systemctl", "--no-block", "start", "quangit-pusher-sync.service")
                    conn.sendall(b"ok")
                except Exception:
                    with contextlib.suppress(OSError):
                        conn.sendall(b"failed")


def units():
    common = """[Unit]
Description=QuangIT Pusher
After=docker.service network-online.target
Wants=docker.service network-online.target
[Service]
UMask=0077
NoNewPrivileges=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
PrivateTmp=yes
ExecStart=/usr/bin/python3 -I /var/lib/quangit-pusher/host/pusher_host.py """
    return {"quangit-pusher.service": common + "serve\nRestart=always\nRestartSec=5\n[Install]\nWantedBy=multi-user.target\n",
            "quangit-pusher-sync.service": common + "sync\nType=oneshot\nTimeoutStartSec=420\n",
            "quangit-pusher-sync.timer": """[Unit]
Description=QuangIT Pusher health, updates and certificate renewal
[Timer]
OnBootSec=45s
OnUnitInactiveSec=2min
Unit=quangit-pusher-sync.service
[Install]
WantedBy=timers.target
"""}


def install(site):
    require(os.geteuid() == 0, "systemd provisioning needs root")
    require(Path("/run/systemd/system").is_dir(), "systemd required")
    private_dir(BASE)
    private_dir(BASE / site["project"])
    private_dir(operator_dir(site))
    private_dir(HOME)
    owner_file = HOME / "owner.json"
    files = units()
    if owner_file.exists():
        require(json.loads(owner_file.read_text()) == site, "another project owns this endpoint")
    else:
        require(not any(os.path.lexists(UNITS / name) for name in files), "existing unit")
        require(not Path("/etc/quangit-realtime.env").exists(), "manual pilot already installed")
        current_app(site)
        require(not existing(site), "existing engine")
        require(not docker("ps", "-q", "--filter", f"publish={PORT}"), "busy port")
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", PORT))
        save(owner_file, site)
    os.chmod(HOME, 0o700)
    os.chmod(operator_dir(site), 0o755)
    for name in ("pusher_host.py", "pusher_ingress.py", "pusher.nginx.conf"):
        atomic(HOME / name, (HERE / name).read_bytes())
    for name, contents in files.items():
        path = UNITS / name
        require(not path.is_symlink() and (not path.exists() or path.read_text().startswith("[Unit]\nDescription=QuangIT Pusher")),
                "unmanaged unit")
        atomic(path, contents.encode(), 0o644)
    run("systemctl", "daemon-reload")
    run("systemctl", "enable", "quangit-pusher.service", "quangit-pusher-sync.timer")
    run("systemctl", "restart", "quangit-pusher.service")
    # Start the timer after first sync so a long-running VPS does not race OnBootSec.
    try:
        return sync(site)
    finally:
        run("systemctl", "start", "quangit-pusher-sync.timer")


def provision(project, host, offline=False):
    if not host:
        return "disabled"
    try:
        site = owner(project, host, offline)
        status = install(site)
    except HostConflict as exc:
        status = "pending · " + str(exc)
    except subprocess.CalledProcessError as exc:
        status = "pending-" + Path(exc.cmd[0]).name + "-" + str(exc.returncode)
    except Exception as exc:
        # A sidecar failure must not undo database initialization or a healthy web release.
        status = "pending-" + type(exc).__name__
    print("Pusher " + host + " · " + status, file=sys.stderr)
    return status


def main():
    if sys.argv[1:] in (["serve"], ["sync"]):
        site = owner(**json.loads((HOME / "owner.json").read_text()))
        if sys.argv[1] == "serve":
            serve(site)
        else:
            print(sync(site))
    elif len(sys.argv) == 3 and sys.argv[1] == "host":
        print(hostname(urlsplit(sys.argv[2]).hostname or "localhost") or "")
    elif len(sys.argv) == 4 and sys.argv[1] == "source":
        if sys.argv[3] != "rt.localhost":
            sys.path.insert(0, str(HERE))
            try:
                import https_ingress
                https_ingress.ensure_https_packages()
            except Exception:
                print("Pusher · check Nginx and Certbot packages", file=sys.stderr)
        provision(sys.argv[2], sys.argv[3])
    else:
        sys.exit("Expected host, source, serve or sync")


if __name__ == "__main__":
    main()
