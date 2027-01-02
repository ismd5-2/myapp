"""One gateway per Compose project. Control traffic is local to the gateway tmpfs."""
import asyncio
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import struct
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vpn_gateway as vpn
import vpn_launcher as launcher

CONTROL = vpn.RUN / "control"
POOL = ipaddress.IPv4Network("198.18.0.0/15")
UUID = re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")


def firewall():
    os.environ["XTABLES_LOCKFILE"] = str(vpn.RUN / "xtables.lock")
    vpn.run("iptables", "-P", "FORWARD", "DROP")
    vpn.run("iptables", "-A", "INPUT", "-i", "qv+", "-j", "DROP")
    vpn.run("iptables", "-A", "FORWARD", "-i", "qv+", "-s", str(POOL), "-o", "eth0", "-j", "ACCEPT")
    vpn.run("iptables", "-A", "FORWARD", "-i", "eth0", "-o", "qv+", "-m", "conntrack",
            "--ctstate", "ESTABLISHED,RELATED", "-j", "ACCEPT")
    vpn.run("iptables", "-t", "nat", "-A", "POSTROUTING", "-s", str(POOL), "-o", "eth0", "-j", "MASQUERADE")


async def endpoint(profile):
    host = vpn.parse(profile)[0]
    records = await asyncio.wait_for(asyncio.get_running_loop().getaddrinfo(
        host, None, family=socket.AF_INET, type=socket.SOCK_STREAM), 10)
    return vpn.public(records[0][4][0])


async def supervise(control, profile, slot):
    # Each child is its own process group, including OpenVPN. A failed worker
    # never owns the shared listener or any other worker's sockets.
    role = "worker" if profile else "dispatch"
    name = vpn.identity(profile) if profile else role
    delay = 1
    while True:
        try:
            if profile:
                remote = await endpoint(profile)
            async with launcher.spawn(control, profile is not None) as (pid, reader, writer):
                if profile:
                    vpn.require(await asyncio.wait_for(reader.readline(), 15) == b"isolated\n")
                    # One end of the veth dies with its namespace, removing both ends.
                    dev = "qv" + str(slot)
                    gateway = str(POOL[slot * 4 + 1])
                    vpn.run("ip", "link", "add", dev, "type", "veth", "peer", "name", "uplink", "netns", str(pid))
                    vpn.run("ip", "address", "add", gateway + "/30", "dev", dev)
                    vpn.run("ip", "link", "set", dev, "up")
                    writer.write(json.dumps([profile, remote, gateway]).encode())
                    await asyncio.wait_for(writer.drain(), 5)
                writer.write_eof()
                started = time.monotonic()
                timeout = 65
                while True:
                    vpn.require(await asyncio.wait_for(reader.readline(), timeout) == b"alive\n")
                    if timeout == 65:
                        print("VPN ready", name, flush=True)
                    timeout = 20
                    if time.monotonic() - started > 120:
                        delay = 1
        except Exception:
            print("VPN retry", name, delay, flush=True)
        finally:
            if profile:
                vpn.channel(name).unlink(missing_ok=True)
                for ext in (".auth", ".lock"):
                    (vpn.RUN / (name + ext)).unlink(missing_ok=True)
        await asyncio.sleep(delay)
        delay = min(60, delay * 2)


def check_controller(stream):
    # Workers and the dispatcher share the tmpfs but have dropped SYS_ADMIN.
    # Only the host's docker exec process may replace the desired inventory.
    pid, uid, _ = struct.unpack("3i", stream.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    vpn.require(uid == 0 and pid > 0)
    status = Path(f"/proc/{pid}/status").read_text()
    effective = re.search(r"^CapEff:\s*([0-9a-f]+)$", status, re.M)
    vpn.require(effective and int(effective[1], 16) & (1 << 21))


class Supervisor:
    def __init__(self, control):
        self.control = control
        self.workers = {}
        self.lock = asyncio.Lock()

    async def apply(self, rows):
        vpn.require(isinstance(rows, list) and len(rows) <= POOL.num_addresses // 4)
        wanted = {}
        for row in rows:
            vpn.require(row["type"] in ("wireguard", "openvpn") and UUID.fullmatch(row["id"])
                        and UUID.fullmatch(row["generation"]) and re.fullmatch("[a-f0-9]{64}", row["token"])
                        and row["id"] not in wanted)
            wanted[row["id"]] = row
        async with self.lock:
            stopping = []
            used = set()
            for key, (profile, slot, task) in list(self.workers.items()):
                if profile == wanted.get(key) and not task.done():
                    used.add(slot)
                    del wanted[key]
                else:
                    task.cancel()
                    stopping.append(task)
                    del self.workers[key]
            await asyncio.gather(*stopping, return_exceptions=True)
            free = (n for n in range(POOL.num_addresses // 4) if n not in used)
            for key, profile in wanted.items():
                slot = next(free)
                self.workers[key] = (profile, slot, asyncio.create_task(supervise(self.control, profile, slot)))

    async def receive(self, reader, writer):
        try:
            check_controller(writer.get_extra_info("socket"))
            payload = await asyncio.wait_for(reader.read(), 15)
            await self.apply(json.loads(payload))
            writer.write(b"ok")
            await writer.drain()
        except Exception:
            print("VPN sync rejected", flush=True)
        finally:
            writer.close()


async def main(control):
    firewall()
    supervisor = Supervisor(control)
    server = await asyncio.start_unix_server(supervisor.receive, CONTROL)
    async with server:
        await supervise(control, None, None)


def sync():
    payload = sys.stdin.buffer.read()
    # Never classify malformed/truncated stdin as a failed supervisor.
    vpn.require(isinstance(json.loads(payload), list))
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(15)
        for _ in range(50):
            try:
                client.connect(str(CONTROL))
                break
            except (FileNotFoundError, ConnectionRefusedError):
                time.sleep(.1)
        client.sendall(payload)
        client.shutdown(socket.SHUT_WR)
        vpn.require(client.recv(2, socket.MSG_WAITALL) == b"ok")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if len(sys.argv) == 1:
            with launcher.Launcher() as control:
                asyncio.run(main(control))
        elif sys.argv[1:] == ["template"]:
            launcher.launch_loop(socket.socket(fileno=3))
        elif sys.argv[1:] == ["sync"]:
            try:
                sync()
            except OSError:
                sys.exit(75)
        else:
            sys.exit(2)
    except Exception:
        sys.exit("VPN supervisor unavailable")
