"""Unprivileged native TUN-pump acceptance using an AF_UNIX datagram pair.
Pass the path to a Linux build of the pinned HevSocks5Tunnel 2.19.1 library.
The SOCKS fixture never connects to the Internet; TCP and UDP echo locally.
"""
import ctypes
import socket
import struct
import sys
import threading
import time


def exact(s, n):
    out = b''
    while len(out) < n:
        chunk = s.recv(n - len(out))
        if not chunk:
            raise EOFError()
        out += chunk
    return out


def checksum(b):
    b += b'\0' if len(b) % 2 else b''
    n = sum(struct.unpack('!%dH' % (len(b) // 2), b))
    n = (n & 65535) + (n >> 16)
    n = (n & 65535) + (n >> 16)
    return ~n & 65535


source = socket.inet_aton('198.18.0.1')
target = socket.inet_aton('203.0.113.10')

def ip(payload, protocol):
    header = struct.pack('!BBHHHBBH4s4s', 0x45, 0, 20 + len(payload), 1, 0, 64, protocol, 0, source, target)
    return header[:10] + struct.pack('!H', checksum(header)) + header[12:] + payload


def tcp(seq, ack, flags, payload=b''):
    header = struct.pack('!HHIIBBHHH', 41001, 443, seq, ack, 5 << 4, flags, 65535, 0, 0)
    check = checksum(source + target + struct.pack('!BBH', 0, 6, len(header) + len(payload)) + header + payload)
    return ip(header[:16] + struct.pack('!H', check) + header[18:] + payload, 6)


listener = socket.socket()
listener.bind(('127.0.0.1', 0))
listener.listen()
listener.settimeout(.2)
relay = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
relay.bind(('127.0.0.1', 0))
relay.settimeout(.2)
stop = threading.Event()
errors = []


def socks(client):
    try:
        with client:
            client.settimeout(3)
            assert exact(client, 1) == b'\5'
            assert 2 in exact(client, exact(client, 1)[0])
            client.sendall(b'\5\2')
            assert exact(client, 1) == b'\1'
            assert exact(client, exact(client, 1)[0]) == b'agent'
            assert exact(client, exact(client, 1)[0]) == b'secret'
            client.sendall(b'\1\0')
            prefix = exact(client, 4)
            assert prefix[0] == 5 and prefix[2] == 0
            exact(client, 4 if prefix[3] == 1 else 16)
            exact(client, 2)
            if prefix[1] == 3:
                client.sendall(b'\5\0\0\1\x7f\0\0\1' + struct.pack('!H', relay.getsockname()[1]))
                while not stop.wait(.1):
                    pass
            else:
                assert prefix[1] == 1
                client.sendall(b'\5\0\0\1\x7f\0\0\1\0\0')
                data = exact(client, 5)
                assert data == b'hello'
                client.sendall(data)
                while not stop.wait(.1):
                    pass
    except Exception as e:
        errors.append(repr(e))


def accept():
    while not stop.is_set():
        try:
            c, _ = listener.accept()
            threading.Thread(target=socks, args=(c,), daemon=True).start()
        except socket.timeout:
            pass


def datagrams():
    while not stop.is_set():
        try:
            data, addr = relay.recvfrom(65535)
            assert data[:4] == b'\0\0\0\1'
            relay.sendto(data, addr)
        except socket.timeout:
            pass


threading.Thread(target=accept, daemon=True).start()
threading.Thread(target=datagrams, daemon=True).start()
pump, engine = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
pump.settimeout(3)
lib = ctypes.CDLL(sys.argv[1])
lib.hev_socks5_tunnel_main_from_str.argtypes = [ctypes.c_char_p, ctypes.c_uint, ctypes.c_int]
config = f'''tunnel:
  mtu: 1500
  ipv4: 198.18.0.1
socks5:
  address: 127.0.0.1
  port: {listener.getsockname()[1]}
  username: agent
  password: secret
  udp: udp
misc:
  log-level: error
'''.encode()
result = []
worker = threading.Thread(target=lambda: result.append(lib.hev_socks5_tunnel_main_from_str(config, len(config), engine.detach())), daemon=True)
worker.start()
time.sleep(.1)
try:
    pump.send(tcp(100, 0, 2))
    synack = pump.recv(65535)
    offset = (synack[0] & 15) * 4
    server_seq = struct.unpack_from('!I', synack, offset + 4)[0]
    assert synack[offset + 13] & 0x12 == 0x12
    pump.send(tcp(101, server_seq + 1, 16))
    pump.send(tcp(101, server_seq + 1, 24, b'hello'))
    for _ in range(10):
        packet = pump.recv(65535)
        offset = (packet[0] & 15) * 4
        size = (packet[offset + 12] >> 4) * 4
        if packet[offset + size:] == b'hello':
            break
    else:
        raise AssertionError('TCP echo not received')
    print('native datagram pump TCP + authenticated SOCKS5 echo PASS')
    pump.send(ip(struct.pack('!HHHH', 41002, 53, 16, 0) + b'udp-test', 17))
    for _ in range(10):
        packet = pump.recv(65535)
        if packet[9] == 17 and packet[-8:] == b'udp-test':
            break
    else:
        raise AssertionError('UDP echo not received')
    print('native datagram pump UDP + SOCKS5 association echo PASS')
    assert not errors, errors
finally:
    stop.set()
    lib.hev_socks5_tunnel_quit()
    worker.join(3)
    pump.close()
    listener.close()
    relay.close()
    assert not worker.is_alive(), 'native tunnel failed to stop'
