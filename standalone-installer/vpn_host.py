"""Host reconciliation of a single private VPN gateway with the verified running app image."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path("/var/lib/quangit-vpn")
UNITS = Path("/etc/systemd/system")
OWNER = "pro.quangit.vpn.owner"
SHARED = "pro.quangit.vpn.shared"
SUPERVISOR = "/app/scripts/vpn_supervisor.py"
GEN = "pro.quangit.vpn.generation"
HEX = re.compile(r"[a-f0-9]{64}")
UUID = re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")


def require(ok):
    if not ok:
        raise ValueError("VPN owner or input mismatch")


def run(*args, data=None):
    return subprocess.run(args, input=data, text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          timeout=30, check=True).stdout.strip()


def docker(*args, **kwargs):
    return run("/usr/bin/docker", "--host", "unix:///var/run/docker.sock", *args, **kwargs)


def current(project):
    cid = docker("ps", "--no-trunc", "-q", "--filter", "label=com.docker.compose.project=" + project,
                 "--filter", "label=com.docker.compose.service=app", "--filter", "health=healthy")
    require(HEX.fullmatch(cid))
    app = json.loads(docker("inspect", cid))[0]
    image = app["Image"]
    require(re.fullmatch("sha256:[a-f0-9]{64}", image))
    require(app["Config"]["Labels"].get("pro.quangit.vpn") == "2")
    nets = app["NetworkSettings"]["Networks"]
    network = next((name for name in (project + "_frontend", project + "_default") if name in nets), None)
    require(network)
    return cid, image, network


def limits(count):
    # Keep headroom for the supervisor, dispatcher and the sync client.
    return {"Memory": (96 + 64 * count) * 1024 * 1024, "PidsLimit": 32 + 12 * count,
            "NanoCpus": min((os.cpu_count() or 1) * 10**9, 350000000 * (count + 1))}


def resources(target):
    return ("--memory", str(target["Memory"]), "--memory-swap", str(target["Memory"]),
            "--pids-limit", str(target["PidsLimit"]), "--cpus", str(target["NanoCpus"] / 10**9))


def launch(project, image, network, target, tun):
    cid = docker("run", "-d", "--pull=never", "--network", network, "--network-alias", "qit-vpn-gateway",
                 "--name", project + "-vpn-gateway", "--label", OWNER + "=" + project,
                 "--label", SHARED + "=2", "--user", "0:0", "--read-only", "--init",
                 "--restart=unless-stopped", "--cap-drop=ALL", "--cap-add=NET_ADMIN", "--cap-add=SYS_ADMIN",
                 "--security-opt=no-new-privileges", "--sysctl", "net.ipv6.conf.all.disable_ipv6=1",
                 "--sysctl", "net.ipv4.ip_forward=1", *resources(target),
                 "--tmpfs", "/run/qit:rw,noexec,nosuid,nodev,mode=0700,size=8m",
                 "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,mode=0700,size=2m",
                 *(["--device", "/dev/net/tun"] if tun else []),
                 "--entrypoint", "/usr/bin/python3", image, "-IB", SUPERVISOR)
    require(HEX.fullmatch(cid))
    return cid


def inventory(project):
    ids = docker("ps", "-aq", "--no-trunc", "--filter", "label=" + OWNER + "=" + project)
    legacy, shared = [], None
    prefix = "/" + project + "-vpn-"
    for cid in ids.splitlines():
        require(HEX.fullmatch(cid))
        info = json.loads(docker("inspect", cid))[0]
        labels = info["Config"]["Labels"]
        name = info["Name"]
        require(name.startswith(prefix) and labels.get(OWNER) == project)
        if name == prefix + "gateway":
            require(shared is None and labels.get(SHARED) == "2")
            shared = (cid, info)
        else:
            require(UUID.fullmatch(name[len(prefix):]) and UUID.fullmatch(labels.get(GEN, "")))
            legacy.append(cid)
    return shared, legacy


def sync(project):
    app, image, network = current(project)
    payload = docker("exec", app, "node", "scripts/vpn-profiles.js", "--host-pipe")
    rows = json.loads(payload)
    require(isinstance(rows, list))
    seen = set()
    for row in rows:
        require(row["type"] in ("openvpn", "wireguard") and UUID.fullmatch(row["id"])
                and UUID.fullmatch(row["generation"]) and HEX.fullmatch(row["token"]))
        require(row["id"] not in seen)
        seen.add(row["id"])

    shared, legacy = inventory(project)
    if rows:
        target = limits(len(rows))
        tun = Path("/dev/net/tun").is_char_device()
        if shared:
            cid, info = shared
            config = info["HostConfig"]
            attached = any(d["PathInContainer"] == "/dev/net/tun" for d in config.get("Devices") or [])
            if (info["Image"] != image or network not in info["NetworkSettings"]["Networks"]
                    or (tun and not attached and any(r["type"] == "openvpn" for r in rows))):
                docker("rm", "-f", cid)
                shared = None
        if not shared:
            cid = launch(project, image, network, target, tun)
        else:
            # Grow in place. Shrinking a live cgroup can kill an unrelated tunnel.
            if any(config[k] < v for k, v in target.items()):
                # Rootless Docker without a cgroup driver records limits on
                # creation but rejects every live update. Keep reconciling.
                if docker("info", "--format", "{{.CgroupDriver}}") == "none":
                    print("VPN · Docker cgroups unavailable, resource limits not enforced.", file=sys.stderr)
                else:
                    docker("update", *resources({k: max(v, config[k]) for k, v in target.items()}), cid)
            if not info["State"]["Running"]:
                docker("start", cid)
        try:
            docker("exec", "-i", cid, "python3", "-IB", SUPERVISOR, "sync", data=payload)
        except subprocess.CalledProcessError as error:
            if error.returncode != 75:
                raise
            # A stalled supervisor cannot restart itself. Rehydrate its empty tmpfs after restart.
            docker("restart", "-t", "5", cid)
            docker("exec", "-i", cid, "python3", "-IB", SUPERVISOR, "sync", data=payload)
    elif shared:
        docker("rm", "-f", shared[0])
    # Never retire an old per-profile gateway on a partial export or failed handoff.
    for old in legacy:
        docker("rm", "-f", old)


def write(path, text):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as tmp:
        tmp.write(text)
    os.replace(tmp.name, path)


def refresh(project):
    # Update only an existing installation for this Compose owner. Keep the
    # operator's timer state and unit settings, including a disabled timer.
    marker, helper = ROOT / "owner", ROOT / "host.py"
    require(re.fullmatch("[a-z0-9][a-z0-9_-]{0,60}", project))
    require(not ROOT.is_symlink() and ROOT.stat().st_uid == 0 and not ROOT.stat().st_mode & 0o077)
    require(marker.is_file() and not marker.is_symlink() and marker.read_text() == project)
    require(helper.is_file() and not helper.is_symlink() and helper.stat().st_uid == 0)
    current(project)
    write(helper, Path(__file__).read_text())


def install(project):
    require(re.fullmatch("[a-z0-9][a-z0-9_-]{0,60}", project))
    ROOT.mkdir(mode=0o700, exist_ok=True)
    require(not ROOT.is_symlink() and ROOT.stat().st_uid == 0 and not ROOT.stat().st_mode & 0o077)
    marker = ROOT / "owner"
    unit = UNITS / "quangit-vpn.service"
    timer = UNITS / "quangit-vpn.timer"
    if marker.exists():
        require(marker.read_text() == project)
    else:
        require(not unit.exists() and not timer.exists())
        write(marker, project)
    write(ROOT / "host.py", Path(__file__).read_text())
    write(unit, """[Unit]
Description=QuangIT VPN gateways
After=docker.service
[Service]
Type=oneshot
UMask=0077
TimeoutStartSec=120
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ExecStart=/usr/bin/python3 -I /var/lib/quangit-vpn/host.py sync
""")
    write(timer, """[Unit]
Description=Reconcile QuangIT VPN gateways
[Timer]
OnBootSec=30s
OnUnitInactiveSec=45s
AccuracySec=5s
[Install]
WantedBy=timers.target
""")
    run("systemctl", "daemon-reload")
    run("systemctl", "enable", "--now", "quangit-vpn.timer")
    run("systemctl", "--no-block", "start", "quangit-vpn.service")
    return "managed"


def enabled():
    return os.environ.get("QUANGIT_VPN_ENABLED", "1") == "1"


def preview():
    if enabled():
        print("VPN · Cài bộ điều phối quangit-vpn.timer sau khi xác minh HTTPS. Dùng chung một container khi có VPN đang bật.")
    else:
        print("VPN · Bỏ qua cài bộ điều phối theo QUANGIT_VPN_ENABLED.")


def provision(project):
    if not enabled():
        return "disabled"
    try:
        # A recovered release may predate VPN support. Check its app before writing host units.
        current(project)
        status = install(project)
        run("systemctl", "is-enabled", "--quiet", "quangit-vpn.timer")
        run("systemctl", "is-active", "--quiet", "quangit-vpn.timer")
    except Exception as error:
        print("VPN · pending · " + type(error).__name__ +
              " · Kiểm tra image ứng dụng và systemctl status quangit-vpn.timer rồi chạy lại bộ cài.",
              file=sys.stderr)
        return "pending"
    print("VPN · Đã bật quangit-vpn.timer.")
    return status


if __name__ == "__main__":
    if sys.argv[1:] == ["sync"]:
        sync((ROOT / "owner").read_text())
    elif len(sys.argv) == 3 and sys.argv[1] == "refresh":
        refresh(sys.argv[2])
    elif len(sys.argv) == 3 and sys.argv[1] == "install":
        print(install(sys.argv[2]))
    else:
        sys.exit(2)
