"""Restricted VPN importer, internal CONNECT dispatcher and isolated tunnel worker."""
import asyncio
import base64
import configparser
import fcntl
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import struct
import subprocess
import sys
import time

RUN = Path("/run/qit")


def require(value):
    if not value:
        raise ValueError("Invalid VPN profile")


def public(address):
    ip = ipaddress.ip_address(address)
    require(ip.version == 4 and ip.is_global and not ip.is_multicast and not ip.is_reserved)
    return str(ip)


def endpoint(host, port):
    require(re.fullmatch(r"[A-Za-z0-9.-]{1,253}", host) and 0 < int(port) <= 65535)
    try:
        return public(str(ipaddress.ip_address(host))), int(port)
    except ValueError:
        require(re.fullmatch(r"(?:[a-zA-Z0-9-]{1,63}\.)+[a-zA-Z]{2,63}", host))
        require(not host.lower().endswith((".local", ".internal", ".localhost")))
        return host, int(port)


def key(value):
    require(re.fullmatch(r"[a-zA-Z0-9+/]{43}=", value) and len(base64.b64decode(value, validate=True)) == 32)
    return value


def wireguard(text):
    c = configparser.ConfigParser(interpolation=None, inline_comment_prefixes=("#", ";"))
    c.read_string(text)
    require(set(c.sections()) == {"Interface", "Peer"} and not c.defaults())
    own, peer = c["Interface"], c["Peer"]
    require(set(own) <= {"privatekey", "address", "dns", "mtu"})
    require(set(peer) <= {"publickey", "presharedkey", "allowedips", "endpoint", "persistentkeepalive"})
    require("0.0.0.0/0" in [v.strip() for v in peer["AllowedIPs"].split(",")])
    addr = ipaddress.ip_interface(own["Address"].split(",")[0].strip())
    require(addr.version == 4)
    host, port = endpoint(*peer["Endpoint"].rsplit(":", 1))
    body = ["[Interface]", "PrivateKey = " + key(own["PrivateKey"]), "[Peer]", "PublicKey = " + key(peer["PublicKey"])]
    if "PresharedKey" in peer:
        body.append("PresharedKey = " + key(peer["PresharedKey"]))
    body.extend(["AllowedIPs = 0.0.0.0/0", "PersistentKeepalive = 25"])
    return host, port, "udp", "\n".join(body), str(addr.ip) + "/32"


def openvpn(text):
    # Rebuild a data-only client profile. Never pass user directives or paths to OpenVPN.
    blocks = {}
    def block(match):
        name, body = match.groups()
        require(name not in blocks and re.fullmatch(r"[A-Za-z0-9+/= \n\r:_.#-]+", body))
        blocks[name] = "<" + name + ">\n" + body.strip() + "\n</" + name + ">"
        return ""
    text = re.sub(r"<(ca|cert|key|tls-auth|tls-crypt)>\s*(.*?)\s*</\1>", block, text, flags=re.S)
    require("ca" in blocks and (("cert" in blocks) == ("key" in blocks)))
    remote = None
    proto = "udp"
    directives = []
    allowed = {
        "auth": r"SHA(?:1|256|384|512)", "cipher": r"AES-(?:128|192|256)-(?:GCM|CBC)",
        "data-ciphers": r"[A-Z0-9:-]+", "key-direction": r"[01]", "tun-mtu": r"1[0-5][0-9]{2}",
        "verify-x509-name": r"[A-Za-z0-9._-]+ (?:name|name-prefix)", "tls-version-min": r"1\.[23]",
        "mssfix": r"\d{3,4}", "reneg-sec": r"\d{1,7}", "explicit-exit-notify": r"[01]"
    }
    for line in text.splitlines():
        line = line.strip()
        if not line or line[0] in "#;":
            continue
        name, *args = line.split()
        if name == "remote":
            require(len(args) == 2)
            value = endpoint(*args)
            remote = remote or value
        elif name == "proto":
            require(args in (["tcp"], ["tcp-client"], ["udp"], ["udp4"], ["tcp4-client"]))
            proto = "tcp" if args[0].startswith("tcp") else "udp"
        elif name == "auth-user-pass":
            require(not args)
        elif name in allowed:
            value = " ".join(args)
            require(re.fullmatch(allowed[name], value))
            directives.append(name + " " + value)
        else:
            require(name in {"client", "dev", "nobind", "persist-key", "persist-tun", "resolv-retry",
                             "remote-random", "remote-cert-tls", "verb", "auth-nocache", "fast-io", "pull",
                             "redirect-gateway", "sndbuf", "rcvbuf", "setenv", "ignore-unknown-option",
                             "ping", "ping-restart", "ping-timer-rem", "mute-replay-warnings"})
    require(remote)
    return remote[0], remote[1], proto, "\n".join(directives + list(blocks.values())), None


def parse(profile):
    require(profile["type"] in ("openvpn", "wireguard") and len(profile["conf"].encode()) <= 65536)
    return (wireguard if profile["type"] == "wireguard" else openvpn)(profile["conf"])


def run(*args, data=None):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, input=data, timeout=10).stdout


def identity(profile):
    return profile["id"] + "." + profile["generation"]


def channel(name):
    require(re.fullmatch(r"[a-f0-9-]{36}\.[a-f0-9-]{36}", name))
    return RUN / (name + ".sock")


def activate(profile, remote, gateway):
    _, port, proto, config, address = parse(profile)
    dev = "wg0" if address else "tun0"
    # This namespace has no Docker interface or cleartext default route.
    os.environ["XTABLES_LOCKFILE"] = str(RUN / (identity(profile) + ".lock"))
    if Path("/proc/net/if_inet6").exists():
        run("ip6tables", "-P", "OUTPUT", "DROP")
    run("iptables", "-P", "OUTPUT", "DROP")
    run("iptables", "-A", "OUTPUT", "-o", dev, "-j", "ACCEPT")
    run("iptables", "-A", "OUTPUT", "-o", "uplink", "-p", proto, "-d", remote, "--dport", str(port), "-j", "ACCEPT")
    run("ip", "address", "add", str(ipaddress.IPv4Address(gateway) + 1) + "/30", "dev", "uplink")
    run("ip", "link", "set", "uplink", "up")
    run("ip", "route", "add", remote + "/32", "via", gateway, "dev", "uplink")
    process = None
    if address:
        run("ip", "link", "add", dev, "type", "wireguard")
        run("wg", "setconf", dev, "/dev/stdin", data=config + "\nEndpoint = " + remote + ":" + str(port) + "\n")
        run("ip", "address", "add", address, "dev", dev)
        run("ip", "link", "set", dev, "mtu", "1380", "up")
    else:
        opts = ["openvpn", "--config", "/dev/stdin", "--client", "--dev", dev, "--proto",
                "tcp-client" if proto == "tcp" else "udp", "--remote", remote, str(port), "--nobind",
                "--remote-cert-tls", "server", "--script-security", "1", "--route-nopull", "--auth-nocache",
                "--pull-filter", "ignore", "ping", "--connect-retry-max", "2", "--ping", "10", "--ping-exit", "60", "--verb", "0"]
        if profile.get("username"):
            require(all(not re.search(r"[\r\n\x00]", profile[k]) for k in ("username", "password")))
            auth = RUN / (identity(profile) + ".auth")
            auth.write_text(profile["username"] + "\n" + profile["password"] + "\n")
            opts.extend(["--auth-user-pass", str(auth)])
        process = subprocess.Popen(opts, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        process.stdin.write((config + "\n").encode())
        process.stdin.close()
        for _ in range(60):
            require(process.poll() is None)
            if any(name == dev for _, name in socket.if_nameindex()) and has_address(dev):
                break
            time.sleep(.5)
        else:
            raise RuntimeError("VPN timeout")
    run("ip", "route", "replace", "default", "dev", dev)
    return dev, process


async def relay(reader, writer):
    while True:
        data = await asyncio.wait_for(reader.read(65536), 310)
        if not data:
            break
        writer.write(data)
        await writer.drain()
    if writer.can_write_eof():
        writer.write_eof()


async def connect(reader, writer, dev, remote, auth):
    upstream = None
    raw = None
    try:
        request = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 6)
        lines = request.decode("ascii").split("\r\n")
        match = re.fullmatch(r"CONNECT ([0-9.]+):(\d{1,5}) HTTP/1\.1", lines[0])
        require(match and any(hmac.compare_digest(line, auth) for line in lines[1:]))
        target, port = public(match[1]), int(match[2])
        require(target != remote and 0 < port <= 65535)
        raw = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        raw.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, dev.encode() + b"\0")
        raw.setblocking(False)
        await asyncio.wait_for(asyncio.get_running_loop().sock_connect(raw, (target, port)), 6)
        response, upstream = await asyncio.open_connection(sock=raw)
        raw = None
        writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        await writer.drain()
        await asyncio.gather(relay(reader, upstream), relay(response, writer))
    except Exception:
        if not upstream:
            writer.write(b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n")
    finally:
        if raw:
            raw.close()
        if upstream:
            upstream.close()
        writer.close()


async def dispatch(reader, writer):
    """The listener has no capabilities. Only the selected worker can open an upstream socket."""
    worker = None
    try:
        request = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 6)
        headers = request.decode("ascii").split("\r\n")
        credentials = [h.split(" ", 2)[2] for h in headers if h.startswith("Proxy-Authorization: Basic ")]
        require(len(credentials) == 1)
        username, token = base64.b64decode(credentials[0], validate=True).decode("ascii").split(":")
        require(re.fullmatch("[a-f0-9]{64}", token))
        # Never construct a path from an unchecked username. The worker checks
        # the complete header in constant time before establishing a connection.
        response, worker = await asyncio.wait_for(asyncio.open_unix_connection(channel(username)), 2)
        worker.write(request)
        await worker.drain()
        await asyncio.gather(relay(reader, worker), relay(response, writer))
    except Exception:
        if not worker:
            writer.write(b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n")
    finally:
        if worker:
            worker.close()
        writer.close()


def has_address(dev):
    # Linux ifreq. Avoid running ip and decoding JSON on every heartbeat.
    request = struct.pack("16s24x", dev.encode("ascii"))
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        try:
            flags = fcntl.ioctl(sock, 0x8913, request)  # SIOCGIFFLAGS
            if not struct.unpack_from("H", flags, 16)[0] & 1:  # IFF_UP
                return False
            fcntl.ioctl(sock, 0x8915, request)  # SIOCGIFADDR requires IPv4
            return True
        except OSError:
            return False


def check_tunnel(dev, process, started):
    if process:
        require(process.poll() is None)
        # A paused OpenVPN process cannot run its own ping timeout.
        require(Path(f"/proc/{process.pid}/stat").read_text().rsplit(")", 1)[1].split()[0] not in ("T", "t", "Z"))
    else:
        # PersistentKeepalive drives initial handshakes and rekeying even while idle.
        latest = int(run("wg", "show", dev, "latest-handshakes").split()[1])
        require(time.time() - latest <= 210 if latest else time.monotonic() - started <= 90)
    require(has_address(dev))


async def serve(job, channel_socket):
    if job is None:
        server = await asyncio.start_server(dispatch, "0.0.0.0", 8181, limit=8192)
    else:
        profile, remote, gateway = job
        dev, process = activate(profile, remote, gateway)
        name = identity(profile)
        auth = "Proxy-Authorization: Basic " + base64.b64encode((name + ":" + profile["token"]).encode()).decode()

        async def handle(reader, writer):
            await connect(reader, writer, dev, remote, auth)

        server = await asyncio.start_unix_server(handle, channel(name), limit=8192)
    started = time.monotonic()
    async with server:
        while True:
            if job is not None:
                check_tunnel(dev, process, started)
            channel_socket.sendall(b"alive\n")
            await asyncio.sleep(5)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if sys.argv[1:] == ["check"]:
            parse(json.load(sys.stdin))
        else:
            sys.exit(2)
    except Exception:
        sys.exit("VPN profile or tunnel unavailable")
