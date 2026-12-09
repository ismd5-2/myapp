#!/usr/bin/env python3
"""Provision the observer transport through the operator's existing pinned SSH access."""

import argparse
import base64
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time


LAB_DIR = Path('/etc/quangit-ci-admission')
PROD_KEYS = Path('/root/.ssh/authorized_keys')
HOST_KEY = Path('/etc/ssh/ssh_host_ed25519_key.pub')
PROD_HELPER = '/www/server/app-update/setup-ci-observer-ssh.py'
LAB_HELPER = '/opt/quangit-ci/event-observer/scripts/setup-ci-observer-ssh.py'
FORCED = ('restrict,command="/usr/bin/timeout --kill-after=5s 185s /usr/bin/php '
          '-d display_errors=0 -d log_errors=0 /www/server/app-update/production-ci-observer.php"')
MARKER = 'quangit-ci-observer'
COMMAND = 'quangit-ci-observer-v1'
MAX_INPUT = 4096
HOST = r'[A-Za-z0-9][A-Za-z0-9.-]{0,252}'
NGINX_SITE = Path('/etc/nginx/conf.d/quangit-standalone.conf')
WEBHOOK_PATH = '/github/workflow'
HTTPS_LOCATION = '''    # QuangIT CI observer webhook
    location = /github/workflow {
        if ($request_method != POST) { return 405; }
        client_max_body_size 256k;
        client_body_timeout 10s;
        proxy_pass http://127.0.0.1:43183;
        proxy_connect_timeout 2s;
        proxy_read_timeout 12s;
    }
'''


def public_key(text):
    match = re.fullmatch(r'ssh-ed25519 ([A-Za-z0-9+/]{68})(?: [^\r\n\x00]{0,240})?', text.rstrip('\n'))
    wire = base64.b64decode(match[1], validate=True) if match else b''
    if len(wire) != 51 or wire[:19] != b'\x00\x00\x00\x0bssh-ed25519\x00\x00\x00\x20':
        raise ValueError('observer_public_key_invalid')
    return 'ssh-ed25519 ' + match[1]


def directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o022:
        raise ValueError('observer_directory_untrusted')


def protected_fd(fd, forbidden):
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & forbidden or info.st_nlink != 1:
        raise ValueError('observer_file_untrusted')


def read(path, limit=MAX_INPUT, forbidden=0o077, missing=False):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        if missing:
            return None
        raise
    with os.fdopen(fd, 'rb') as stream:
        protected_fd(stream.fileno(), forbidden)
        data = stream.read(limit + 1)
        if len(data) > limit:
            raise ValueError('observer_file_too_large')
        return data.decode('utf-8')


@contextmanager
def lock(path, open_flags=os.O_RDWR, forbidden=0o077):
    fd = os.open(path, open_flags | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        protected_fd(fd, forbidden)
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield fd
    finally:
        os.close(fd)


def publish(data, target):
    # Commit protected state without replacing a file an operator has already installed.
    with tempfile.TemporaryDirectory(dir=target.parent, prefix='.observer-') as temp:
        stage = Path(temp) / 'write'
        with stage.open('xb') as stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(data.encode('utf-8'))
            stream.flush()
            os.fsync(stream.fileno())
        command(['/usr/bin/mv', '-T', '--no-clobber', '--', str(stage), str(target)],
                failure='observer_publish_failed')
        if stage.exists():
            raise ValueError('observer_existing_configuration_changed')
        fd = os.open(target.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def command(args, payload=None, failure='observer_command_failed', timeout=30):
    try:
        result = subprocess.run(args, input=payload or '', capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError(failure) from exc
    if result.returncode != 0:
        # The remote helper emits a fixed diagnostic code. Other output stays local.
        message = result.stderr.strip()
        if not re.fullmatch(r'observer_[a-z0-9_]{1,80}', message):
            message = failure
        raise ValueError(message)
    if len(result.stdout) > MAX_INPUT:
        raise ValueError('observer_response_invalid')
    return result.stdout.strip()


def endpoint(data):
    host, port = data.get('host'), data.get('port')
    if not isinstance(host, str) or not re.fullmatch(HOST, host) or type(port) is not int or not 1 <= port <= 65535:
        raise ValueError('observer_endpoint_invalid')
    return host.lower(), port


def known_host(host, port, key):
    name = host if port == 22 else f'[{host}]:{port}'
    return f'{name} {key}\n'


def probe(config):
    host, port = endpoint(config)
    args = ['/usr/bin/ssh', '-F', '/dev/null', '-T', '-p', str(port), '-i', config['key'],
            '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'IdentitiesOnly=yes',
            '-o', 'IdentityAgent=none', '-o', 'GlobalKnownHostsFile=/dev/null',
            '-o', 'UserKnownHostsFile=' + config['knownHosts'], '-o', 'HostKeyAlgorithms=ssh-ed25519',
            '-o', 'UpdateHostKeys=no', '-o', 'ClearAllForwardings=yes', '-o', 'ConnectTimeout=8',
            '--', 'root@' + host, COMMAND]
    try:
        reply = json.loads(command(args, '{"op":"probe"}\n', 'observer_broker_probe_failed', timeout=15))
    except json.JSONDecodeError as exc:
        raise ValueError('observer_broker_probe_failed') from exc
    if (not isinstance(reply, dict) or reply.get('ok') is not True or type(reply.get('version')) is not int or
            reply != {'ok': True, 'version': 1, 'authority': 'observation_only'}):
        raise ValueError('observer_broker_probe_failed')


def existing_config(saved, host, port, expected_pin):
    config = json.loads(saved)
    if not isinstance(config, dict) or endpoint(config) != (host, port):
        raise ValueError('observer_existing_configuration_mismatch')
    for field in ('key', 'knownHosts'):
        path = config.get(field)
        if not isinstance(path, str) or not re.fullmatch(r'/[A-Za-z0-9_./-]+', path) or str(Path(path).resolve()) != path:
            raise ValueError('observer_existing_configuration_mismatch')
        read(Path(path), 65536)
    # Check the exact pinned host key, including installations with hashed known_hosts entries.
    expected_host, expected_type, expected_key = expected_pin.split()
    found = command(['/usr/bin/ssh-keygen', '-F', expected_host, '-f', config['knownHosts']],
                    failure='observer_existing_host_pin_mismatch')
    keys = [line.split()[1:] for line in found.splitlines() if line and not line.startswith('#')]
    if keys != [[expected_type, expected_key]]:
        raise ValueError('observer_existing_host_pin_mismatch')
    return config


def lab_setup(action, data, root=LAB_DIR, check=probe):
    host, port = endpoint(data)
    public_host_key = public_key(data['hostKey'])
    pin = known_host(host, port, public_host_key)
    directory(root.parent)
    root.mkdir(mode=0o700, exist_ok=True)
    directory(root)
    with lock(root / 'observer-provision.lock'):
        config_file, key, hosts = (root / name for name in ('observer.json', 'observer-ed25519', 'observer-known-hosts'))
        saved = read(config_file, missing=True)
        if saved is not None:
            check(existing_config(saved, host, port, pin))
            return {'status': 'existing'}
        previous_pin = read(hosts, missing=True)
        if previous_pin is None and action == 'prepare':
            publish(pin, hosts)
        elif previous_pin != pin:
            raise ValueError('observer_existing_host_pin_mismatch')
        if read(key, 65536, missing=True) is None and action == 'prepare':
            with tempfile.TemporaryDirectory(dir=root, prefix='.key-') as temp:
                generated = Path(temp) / 'key'
                command(['/usr/bin/ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', MARKER, '-f', str(generated)],
                        failure='observer_key_generation_failed')
                publish(read(generated, 65536), key)
        pub = public_key(command(['/usr/bin/ssh-keygen', '-y', '-f', str(key)], failure='observer_private_key_invalid'))
        if action == 'prepare':
            return {'status': 'prepared', 'publicKey': pub}
        if pub != data.get('publicKey'):
            raise ValueError('observer_prepared_key_changed')
        config = {'host': host, 'port': port, 'key': str(key), 'knownHosts': str(hosts)}
        check(config)
        publish(json.dumps(config) + '\n', config_file)
        return {'status': 'configured'}


def enroll(text, authorized=PROD_KEYS):
    key = public_key(text)
    managed = f'{FORCED} {key} {MARKER}'
    directory(authorized.parent.parent)
    authorized.parent.mkdir(mode=0o700, exist_ok=True)
    directory(authorized.parent)
    with lock(authorized, os.O_RDWR | os.O_APPEND, forbidden=0o022) as fd:
        data = os.read(fd, 1048577)
        if len(data) > 1048576:
            raise ValueError('observer_authorized_keys_too_large')
        active = [row for row in data.decode().splitlines() if row.strip() and not row.lstrip().startswith('#')]
        key_field = re.compile(r'(?<!\S)ssh-ed25519[ \t]+' + re.escape(key.split()[1]) + r'(?!\S)')
        matches = [row for row in active if row.rstrip().endswith(' ' + MARKER) or key_field.search(row)]
        if matches == [managed]:
            return {'status': 'existing'}
        if matches:
            raise ValueError('observer_authorized_key_conflict')
        record = (b'\n' if data and not data.endswith(b'\n') else b'') + (managed + '\n').encode()
        if os.write(fd, record) != len(record):
            raise ValueError('observer_authorized_key_write_failed')
        os.fsync(fd)
        if not os.path.samestat(os.fstat(fd), authorized.lstat()):
            raise ValueError('observer_authorized_keys_changed')
        return {'status': 'enrolled'}


def invoke(target, helper, action, data=None):
    if not re.fullmatch(r'(?:[A-Za-z_][A-Za-z0-9_.-]{0,63}@)?' + HOST, target):
        raise ValueError('observer_management_target_invalid')
    args = ['/usr/bin/ssh', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'UpdateHostKeys=no', '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no',
            '-o', 'ConnectTimeout=8', '--', target]
    privilege = [] if target.startswith('root@') else ['sudo', '-n', '--']
    args += privilege + ['/usr/bin/python3', helper, action]
    failure = 'observer_production_management_ssh_failed' if helper == PROD_HELPER else 'observer_lab_management_ssh_failed'
    return json.loads(command(args, json.dumps(data or {}) + '\n', failure))


def replace_nginx_site(site, previous, updated):
    with tempfile.TemporaryDirectory(dir=site.parent, prefix='.observer-nginx-') as temp:
        staged = Path(temp) / 'site'
        with staged.open('xb') as stream:
            os.fchmod(stream.fileno(), stat.S_IMODE(site.lstat().st_mode))
            stream.write(updated.encode('utf-8'))
            stream.flush()
            os.fsync(stream.fileno())
        if read(site, 65536, forbidden=0o022) != previous:
            raise ValueError('observer_ingress_site_changed')
        os.replace(staged, site)


def reload_nginx():
    command(['/usr/sbin/nginx', '-t', '-q'], failure='observer_ingress_config_invalid')
    command(['/usr/bin/systemctl', 'reload', 'nginx.service'], failure='observer_ingress_reload_failed')


def probe_https(domain):
    args = ['/usr/bin/curl', '--silent', '--show-error', '--noproxy', '*', '--proto', '=https',
            '--connect-timeout', '2', '--max-time', '2', '--resolve', domain + ':443:127.0.0.1',
            '--output', '/dev/null', '--write-out', '%{http_code}', 'https://' + domain + WEBHOOK_PATH]
    for attempt in range(4):
        if attempt:
            time.sleep(0.5)
        try:
            if command(args, failure='observer_ingress_probe_failed', timeout=3) == '405' and command(
                args + ['--header', 'Content-Type: application/json', '--data-binary', '{}'],
                failure='observer_ingress_probe_failed', timeout=3
            ) == '401':
                return
        except ValueError:
            continue
    raise ValueError('observer_ingress_probe_failed')


def https_ingress(domain, site=NGINX_SITE, activate=reload_nginx, probe=probe_https):
    if not isinstance(domain, str) or '.' not in domain or not re.fullmatch(HOST, domain):
        raise ValueError('observer_ingress_domain_invalid')
    domain = domain.lower()
    directory(site.parent)
    anchor = 'server {\n    listen 443 ssl;\n    server_name ' + domain + ';\n'
    with lock(site.parent / '.quangit-ci-observer-nginx.lock'):
        previous = read(site, 65536, forbidden=0o022)
        if previous.count(anchor) != 1:
            raise ValueError('observer_ingress_site_mismatch')
        if previous.count(WEBHOOK_PATH) == 1 and anchor + HTTPS_LOCATION in previous:
            try:
                probe(domain)
            except ValueError:
                activate()
                probe(domain)
            return {'status': 'existing'}
        if WEBHOOK_PATH in previous:
            raise ValueError('observer_ingress_route_conflict')
        updated = previous.replace(anchor, anchor + HTTPS_LOCATION, 1)
        replace_nginx_site(site, previous, updated)
        try:
            activate()
            probe(domain)
        except (OSError, ValueError):
            replace_nginx_site(site, updated, previous)
            activate()
            raise
    return {'status': 'configured'}


def setup(quangpro, production, host, port, remote=invoke):
    host, port = endpoint({'host': host, 'port': port})
    identity = remote(production, PROD_HELPER, 'host-key')
    request = {'host': host, 'port': port, 'hostKey': public_key(identity['hostKey'])}
    prepared = remote(quangpro, LAB_HELPER, 'prepare', request)
    if prepared['status'] == 'existing':
        return prepared
    if prepared['status'] != 'prepared':
        raise ValueError('observer_prepare_invalid')
    key = public_key(prepared['publicKey'])
    registered = remote(production, PROD_HELPER, 'enroll', {'publicKey': key})
    if registered.get('status') not in ('existing', 'enrolled'):
        raise ValueError('observer_enrollment_invalid')
    result = remote(quangpro, LAB_HELPER, 'publish', request | {'publicKey': key})
    if result.get('status') not in ('configured', 'existing'):
        raise ValueError('observer_publish_invalid')
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    actions = cli.add_subparsers(dest='action', required=True)
    user = actions.add_parser('ensure', help='Install the transport through pre-authorized SSH on both hosts')
    user.add_argument('--quangpro', required=True, help='SSH management alias for the Lab host')
    user.add_argument('--production', required=True, help='SSH management alias for the Production host')
    user.add_argument('--broker-host', required=True, help='Production address reachable from Lab')
    user.add_argument('--broker-port', type=int, default=22)
    user.add_argument('--https-domain', help='Use the existing HTTPS site for signed GitHub webhook deliveries')
    for name in ('host-key', 'prepare', 'enroll', 'publish', 'https-ingress'):
        actions.add_parser(name)
    args = cli.parse_args()
    if args.action == 'ensure':
        result = setup(args.quangpro, args.production, args.broker_host, args.broker_port)
        if args.https_domain:
            result['httpsIngress'] = invoke(args.quangpro, LAB_HELPER, 'https-ingress', {'domain': args.https_domain})['status']
        return result
    if os.geteuid() != 0:
        raise ValueError('observer_operator_required')
    os.umask(0o077)
    if args.action == 'host-key':
        return {'hostKey': public_key(read(HOST_KEY, forbidden=0o022))}
    raw = sys.stdin.buffer.read(MAX_INPUT + 1)
    if len(raw) > MAX_INPUT:
        raise ValueError('observer_input_invalid')
    data = json.loads(raw)
    if args.action == 'enroll':
        return enroll(data['publicKey'])
    if args.action == 'https-ingress':
        return https_ingress(data['domain'])
    return lab_setup(args.action, data)


if __name__ == '__main__':
    try:
        print(json.dumps(main()))
    except (ValueError, KeyError, OSError, TypeError, AttributeError) as exc:
        code = str(exc)
        print(code if re.fullmatch(r'observer_[a-z0-9_]{1,80}', code) else 'observer_provision_failed', file=sys.stderr)
        sys.exit(2)
