"""One gateway per Compose project. Control traffic is local to the gateway tmpfs."""
import asyncio
import ctypes
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import socket
import struct
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vpn_gateway as vpn

CONTROL = vpn.RUN / "control"
POOL = ipaddress.IPv4Network("198.18.0.0/15")
UUID = re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")


def child(role):
    # Only the launcher needs SYS_ADMIN for CLONE_NEWNET. Drop it before
    # reading any credentials or listening. Docker no-new-privileges prevents
    # execve from restoring capabilities (including in OpenVPN and iproute2).
    # Fail closed if an operator removed the required Docker security option.
    vpn.require(re.search(r"^NoNewPrivs:\s*1$", Path("/proc/self/status").read_text(), re.M))
    if role == "worker":
        os.unshare(os.CLONE_NEWNET)
    net_admin = 1 << 12 if role == "worker" else 0
    header = (ctypes.c_uint32 * 2)(0x20080522, 0)  # Linux capability ABI v3
    caps = (ctypes.c_uint32 * 6)(net_admin, net_admin, 0, 0, 0, 0)
    vpn.require(ctypes.CDLL(None).capset(header, caps) == 0)
    os.execv(sys.executable, [sys.executable, "-IB", vpn.__file__, role])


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


async def supervise(profile, slot):
    # Each child is its own process group, including OpenVPN. A failed worker
    # never owns the shared listener or any other worker's sockets.
    role = "worker" if profile else "dispatch"
    name = vpn.identity(profile) if profile else role
    delay = 1
    while True:
        process = None
        try:
            if profile:
                remote = await endpoint(profile)
            process = await asyncio.create_subprocess_exec(
                sys.executable, "-IB", __file__, role, start_new_session=True,
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            if profile:
                vpn.require(await asyncio.wait_for(process.stdout.readline(), 15) == b"isolated\n")
                # One end of the veth dies with its namespace, removing both ends.
                dev = "qv" + str(slot)
                gateway = str(POOL[slot * 4 + 1])
                vpn.run("ip", "link", "add", dev, "type", "veth", "peer", "name", "uplink", "netns", str(process.pid))
                vpn.run("ip", "address", "add", gateway + "/30", "dev", dev)
                vpn.run("ip", "link", "set", dev, "up")
                process.stdin.write(json.dumps([profile, remote, gateway]).encode())
                await asyncio.wait_for(process.stdin.drain(), 5)
            process.stdin.close()
            started = time.monotonic()
            timeout = 65
            while True:
                vpn.require(await asyncio.wait_for(process.stdout.readline(), timeout) == b"alive\n")
                if timeout == 65:
                    print("VPN ready", name, flush=True)
                timeout = 20
                if time.monotonic() - started > 120:
                    delay = 1
        except Exception:
            print("VPN retry", name, delay, flush=True)
        finally:
            if process:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                await process.wait()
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
    def __init__(self):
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
                self.workers[key] = (profile, slot, asyncio.create_task(supervise(profile, slot)))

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


async def main():
    firewall()
    supervisor = Supervisor()
    server = await asyncio.start_unix_server(supervisor.receive, CONTROL)
    async with server:
        await supervise(None, None)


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
            asyncio.run(main())
        elif sys.argv[1:] == ["sync"]:
            try:
                sync()
            except OSError:
                sys.exit(75)
        elif sys.argv[1:] in (["worker"], ["dispatch"]):
            child(sys.argv[1])
        else:
            sys.exit(2)
    except Exception:
        sys.exit("VPN supervisor unavailable")
