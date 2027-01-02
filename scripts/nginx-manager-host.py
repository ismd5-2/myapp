#!/usr/bin/env python3
"""Bounded, fixed-action Nginx host protocol. Install outside the writable checkout."""
import base64
import contextlib
import datetime
import fcntl
import hashlib
import ipaddress
import json
import os
import re
import selectors
import shutil
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

VERSION = 1
POLICY = Path('/www/server/app-update/nginx-manager.json')
STATE = Path('/www/backup/app-updates/nginx-manager')
INSTALLED = Path('/www/server/app-update/nginx-manager-host.py')
MAX = 196608
MARKER = '# ISMD5 NGINX MANAGER v1\n'
SERVICE_ACTIONS = {'start', 'stop', 'restart', 'reload', 'enable', 'disable'}
HTTPS_ACTIONS = {'https-issue', 'https-renew'}
HTTPS_HOME = Path('/etc/letsencrypt/ismd5-nginx')
HTTPS_WEBROOT = Path('/var/www/html/ismd5-nginx-acme')
HTTPS_VHOSTS = Path('/etc/nginx/conf.d')
HTTPS_UNITS = Path('/etc/systemd/system')
HTTPS_UNIT = 'ismd5-nginx-https-renew'
HTTPS_MARKER = '# ISMD5 NGINX MANAGER HTTPS v1'
CERTBOT = '/usr/bin/certbot'
HTTPS_LIMIT = 40
CLOUDFLARE_IPS = 'https://api.cloudflare.com/client/v4/ips'
CLOUDFLARE_REAL_IP_UNIT = 'ismd5-nginx-cloudflare-real-ip'
CLOUDFLARE_REAL_IP_MARKER = '# ISMD5 managed Cloudflare client IP'
LEGACY_REAL_IP_MARKER = '# QuangIT managed Cloudflare client IP'
LEGACY_REAL_IP_UNIT = 'quangit-nginx-cloudflare-real-ip'


def fail(code):
    raise ValueError(code)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def clean(value):
    text = str(value)
    text = re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', text)
    text = re.sub(r'[\x00-\x08\x0b-\x1f\x7f]', '', text)
    text = re.sub(r'(https?://)[^\s/@]+:[^\s/@]+@', r'\1[redacted]@', text)
    text = re.sub(r'([?&][^\s=&"\']{1,100}=)[^\s&"\']*', r'\1[redacted]', text)
    text = re.sub(r'''(?i)(?<![?&\w])(["']?(?:authorization|cookie|set-cookie|password|secret|token|api[_-]?key|(?:access|refresh|id)[_-]?token|client[_-]?secret|private[_-]?key|session[_-]?id|credentials?)["']?\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\n,;]+)''', r'\1[redacted]', text)
    def redact_directive(match):
        sensitive = re.search(r'authorization|cookie|secret|password|token|api[_-]?key|credential|private[_-]?key|session', match[2], re.I)
        return match[1] + match[2] + (' [redacted];' if sensitive else match[3] + ';')
    text = re.sub(r'(?im)^([ \t]*(?:proxy_set_header|fastcgi_param|set)\s+)([^\s;]+)([ \t]+[^;\n]*);', redact_directive, text)
    return text


def command(args, timeout=8, limit=262144, okay=False):
    """No shell, capped stdout/stderr, bounded deadline and process group cleanup."""
    p = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, start_new_session=True,
                         env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LC_ALL': 'C', 'DEBIAN_FRONTEND': 'noninteractive'})
    out = bytearray()
    end = time.monotonic() + timeout
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(p.stdout, selectors.EVENT_READ)
            while selector.get_map():
                if time.monotonic() >= end:
                    fail('command_timeout')
                for key, _ in selector.select(min(0.1, end - time.monotonic())):
                    block = os.read(key.fileobj.fileno(), 16384)
                    if not block:
                        selector.unregister(key.fileobj)
                    else:
                        out.extend(block)
                        if len(out) > limit:
                            fail('command_output_limit')
        code = p.wait(timeout=max(0.1, end - time.monotonic()))
        if code and not okay:
            fail('command_failed_' + Path(args[0]).name)
        return code, out.decode('utf-8', 'replace').strip()
    finally:
        if p.poll() is None:
            import signal
            os.killpg(p.pid, signal.SIGKILL)
            p.wait()
        p.stdout.close()


def trusted(path, missing=False):
    path = Path(path)
    for part in reversed([path, *path.parents][:-1]):
        try:
            s = part.lstat()
        except FileNotFoundError:
            if missing:
                continue
            raise
        if stat.S_ISLNK(s.st_mode) or s.st_uid != 0 or s.st_mode & 0o022:
            fail('untrusted_path')
    return path


def read(path, limit=MAX):
    fd = os.open(str(path), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        s = os.fstat(fd)
        if not stat.S_ISREG(s.st_mode) or s.st_size > limit:
            fail('file_budget')
        return os.read(fd, limit + 1).decode('utf-8', 'replace')
    finally:
        os.close(fd)


def policy():
    if not POLICY.exists():
        return {}
    trusted(POLICY)
    value = json.loads(read(POLICY, 32768))
    return value if isinstance(value, dict) else {}


def state():
    trusted(STATE.parent, missing=True)
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    trusted(STATE)
    directory = os.open(STATE.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    files = list(STATE.glob('*.json'))
    for file in files:
        if file.stat().st_mtime < time.time() - 3600:
            item = json.loads(read(file, 524288))
            if item.get('status') == 'preview' and item.get('expiresAt', 0) < time.time():
                file.unlink()
                continue
            if file.stat().st_mtime >= time.time() - 90 * 86400:
                continue
            if item.get('status') not in ('queued', 'running'):
                file.unlink()
    if len(list(STATE.glob('*.json'))) > 1500:
        fail('history_budget')
    return STATE


def save(path, data):
    raw = json.dumps(data, separators=(',', ':')).encode()
    if len(raw) > 524288:
        fail('state_budget')
    fd, name = tempfile.mkstemp(dir=path.parent, prefix='.nginx-')
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'wb') as f:
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def identity():
    return hashlib.sha256(read('/etc/machine-id', 256).strip().encode()).hexdigest()


def os_info():
    return dict(re.findall(r'^([A-Z_]+)=["\']?([^\n"\']+)', read(trusted(Path('/etc/os-release').resolve()), 8192), re.M))


def test_config(instance):
    code, output = command([instance['binary'], '-t', '-c', instance['config']], okay=True)
    return {'valid': code == 0, 'output': clean(output)[-8192:]}



def system_service():
    code, unit = command(['systemctl', 'show', 'nginx', '--property=ExecStart', '--value'], okay=True)
    # A migrated vhost directory does not establish an aaPanel installation.
    return code == 0 and re.search(r'(?:^|[=\s])/usr/sbin/nginx(?:[;\s]|$)', unit) is not None and '/www/server/nginx/' not in unit


def config_roots(item):
    if item['kind'] == 'aapanel':
        return [Path('/www/server/nginx/conf').resolve()]
    roots = [Path('/etc/nginx')]
    extra = policy().get('configRoots', [])
    if not isinstance(extra, list) or len(extra) > 4:
        fail('invalid_config_roots')
    for raw in extra:
        if not isinstance(raw, str) or len(raw) > 256:
            fail('invalid_config_roots')
        root = Path(raw)
        if not root.is_absolute() or len(root.parts) < 4 or root.resolve() != root or not root.is_dir():
            fail('invalid_config_roots')
        trusted(root)
        roots.append(root)
    return roots


def instances():
    cfg = policy()
    result = []
    for name, binary, config, kind in [
        ('system', '/usr/sbin/nginx', '/etc/nginx/nginx.conf', 'system'),
        ('aapanel', '/www/server/nginx/sbin/nginx', '/www/server/nginx/conf/nginx.conf', 'aapanel')
    ]:
        if not Path(binary).exists() or not Path(config).is_file():
            continue
        _, version = command([binary, '-v'], okay=True)
        _, active = command(['systemctl', 'is-active', 'nginx'], okay=True)
        _, enabled = command(['systemctl', 'is-enabled', 'nginx'], okay=True)
        source = read(config)
        _, pid_text = command(['systemctl', 'show', 'nginx', '--property=MainPID', '--value'], okay=True)
        main_pid = int(pid_text) if pid_text.isdigit() else None
        row = {'id': name, 'kind': kind, 'binary': binary, 'config': config,
               'version': clean(version), 'mainPid': main_pid, 'state': active if kind == 'system' else 'unknown',
               'enabled': enabled if kind == 'system' else 'unknown',
               'revision': digest([source, version, cfg]), 'capabilities': {'logs': True, 'config': True}}
        profile = os_info()
        accepted = (profile.get('ID'), profile.get('VERSION_ID')) in {('ubuntu', '24.04'), ('debian', '12'), ('almalinux', '9.8')}
        supported = kind == 'system' and accepted and system_service()
        row['capabilities'].update({'service': supported and enabled not in ('masked', 'masked-runtime') and cfg.get('service') is True,
            'write': supported and enabled not in ('masked', 'masked-runtime') and cfg.get('config') is True,
            'install': supported and enabled not in ('masked', 'masked-runtime') and cfg.get('packages') is True})
        if kind == 'system':
            _, details = command(['systemctl', 'show', 'nginx', '--property=ActiveEnterTimestamp,SubState,MemoryCurrent,TasksCurrent,FragmentPath'], okay=True)
            row['serviceDetails'] = dict(line.split('=', 1) for line in details.splitlines() if '=' in line)
            row['workers'] = len(worker_ids(row)) if main_pid else 0
        row['test'] = test_config(row)
        result.append(row)
    if not result and not Path('/www/server/nginx/sbin/nginx').exists() and os_info().get('ID') in ('ubuntu', 'debian', 'almalinux'):
        result.append({'id': 'system', 'kind': 'system', 'state': 'not_installed', 'version': '',
            'binary': '/usr/sbin/nginx', 'config': '/etc/nginx/nginx.conf', 'revision': digest(cfg),
            'capabilities': {'install': cfg.get('packages') is True and (os_info().get('ID'), os_info().get('VERSION_ID')) in {('ubuntu', '24.04'), ('debian', '12'), ('almalinux', '9.8')}, 'service': False, 'config': False, 'logs': False, 'write': False}})
    # Fleet-managed container instances remain owned by the existing controller.
    if shutil.which('docker'):
        code, output = command(['docker', 'ps', '--format', '{{.ID}} {{.Names}} {{.Image}}'], okay=True)
        if code == 0:
            for line in output.splitlines()[:32]:
                parts = line.split(' ', 2)
                if len(parts) == 3 and 'nginx' in parts[2].lower():
                    result.append({'id': 'container-' + parts[0], 'kind': 'controller' if 'ismd5' in parts[1] else 'container',
                        'label': parts[1], 'state': 'running', 'capabilities': {'logs': False, 'config': False, 'service': False, 'write': False, 'install': False},
                        'reason': 'use_existing_controller'})
    return result


def instance(name):
    return next((x for x in instances() if x['id'] == name), None) or fail('instance_not_found')


def config_files(item):
    if not item['capabilities'].get('config'):
        return []
    # Nginx determines its own includes. Arbitrary caller paths never reach this command.
    code, output = command([item['binary'], '-T', '-c', item['config']], limit=1048576, okay=True)
    names = re.findall(r'^# configuration file (.+):$', output, re.M)
    if not names:
        names = [item['config']]
    roots = config_roots(item)
    result = []
    for name in dict.fromkeys(names):
        path = Path(name).resolve()
        if not any(path.is_relative_to(root) for root in roots) or not path.is_file():
            continue
        s = path.stat()
        if s.st_uid != 0 or s.st_mode & 0o022:
            continue
        content = read(path)
        owned = str(path.parent) == '/etc/nginx/conf.d' and path.name.startswith('ismd5-managed-') and content.startswith(MARKER)
        existing = item['kind'] == 'system' and policy().get('existingConfig') is True
        # Certificate vhosts are owned by the HTTPS enrollment and scheduler.
        managed_https = content.startswith(HTTPS_MARKER + ' ')
        editable = clean(content) == content
        result.append({'id': digest(str(path))[:24], 'path': str(path), 'content': clean(content),
                       'revision': digest(content), 'owned': owned,
                       'writable': editable and not managed_https and (owned or existing) and item['capabilities'].get('write', False),
                       'reason': 'redacted_configuration' if not editable else None})
        if len(result) >= 64:
            break
    return result


def sources(item):
    found = ([{'id': digest([item['id'], 'journal'])[:24], 'kind': 'service', 'label': 'nginx.service', '_journal': True}]
             if item['id'] == 'system' and item.get('state') != 'not_installed' else [])
    # Fleet is a separate process with its own error log; the system log can be empty.
    fleet = Path('/var/lib/ismd5-fleet/primary/proxy-error.log')
    if item['id'] == 'system' and fleet.is_file():
        try:
            trusted(fleet)
            found.append({'id': digest([item['id'], str(fleet)])[:24], 'kind': 'error_log', 'label': 'Fleet / proxy-error.log', '_path': str(fleet)})
        except (ValueError, OSError):
            pass
    for config in config_files(item):
        for typ, raw in re.findall(r'^\s*(access_log|error_log)\s+([^;\s]+)', config['content'], re.M):
            if raw in ('off', 'stderr') or raw.startswith('syslog:') or '$' in raw:
                continue
            path = Path(raw)
            if not path.is_absolute():
                continue
            resolved = path.resolve()
            roots = ['/var/log/nginx', '/www/wwwlogs', '/www/server/nginx/logs']
            roots.extend(policy().get('logRoots', []))
            if not any(resolved.is_relative_to(Path(root).resolve()) for root in roots):
                continue
            if not resolved.is_file():
                continue
            found.append({'id': digest([item['id'], str(resolved)])[:24], 'kind': typ, 'label': resolved.name, '_path': str(resolved)})
    return list({x['id']: x for x in found}.values())[:32]


def parsed_log(line):
    import datetime
    import ipaddress
    result = {'format': 'text', 'status': None, 'ip': None, 'at': None}
    try:
        raw = json.loads(line)
        if not isinstance(raw, dict):
            return result
        status = raw.get('status')
        if str(status).isdigit() and 100 <= int(status) <= 599:
            result['status'] = int(status)
        remote = raw.get('remote_addr', raw.get('ip'))
        if isinstance(remote, str):
            try:
                result['ip'] = ipaddress.ip_address(remote).compressed
            except ValueError:
                pass
        stamp = raw.get('time_iso8601', raw.get('timestamp', raw.get('time_local')))
        if isinstance(stamp, str) and len(stamp) < 80:
            try:
                result['at'] = datetime.datetime.fromisoformat(stamp.replace('Z', '+00:00')).timestamp()
            except ValueError:
                try:
                    result['at'] = datetime.datetime.strptime(stamp, '%d/%b/%Y:%H:%M:%S %z').timestamp()
                except ValueError:
                    pass
        if result['status'] is not None or result['ip'] is not None or result['at'] is not None:
            result['format'] = 'json'
        return result
    except ValueError:
        pass
    match = re.match(r'^(\S+) \S+ \S+ \[([^\]]+)\] "[^"\n]*" ([1-5][0-9]{2}) ', line)
    if match:
        result['format'], result['status'] = 'combined', int(match[3])
        try:
            result['ip'] = ipaddress.ip_address(match[1]).compressed
            result['at'] = datetime.datetime.strptime(match[2], '%d/%b/%Y:%H:%M:%S %z').timestamp()
        except ValueError:
            pass
    match = re.match(r'^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) \[([a-z]+)\]', line)
    if match:
        result['format'], result['severity'] = 'error', match[2]
        # Nginx error timestamps use the host timezone.
        try:
            result['at'] = time.mktime(time.strptime(match[1], '%Y/%m/%d %H:%M:%S'))
        except ValueError:
            pass
        remote = re.search(r'(?:^|, )client: ([^, ]+)', line)
        if remote:
            try:
                result['ip'] = ipaddress.ip_address(remote[1]).compressed
            except ValueError:
                pass
    return result


def log_matches(record, body):
    import ipaddress
    status = body.get('status')
    if status:
        if not isinstance(status, str) or not re.fullmatch(r'[1-5](?:[0-9]{2}|xx)', status):
            fail('invalid_status_filter')
        actual = record.get('status')
        if actual is None or (actual // 100 != int(status[0]) if status.endswith('xx') else actual != int(status)):
            return False
    ip = body.get('ip')
    if ip:
        try:
            wanted = ipaddress.ip_address(ip).compressed
        except ValueError:
            fail('invalid_ip_filter')
        if record.get('ip') != wanted:
            return False
    for key, compare in [('since', lambda x, y: x >= y), ('until', lambda x, y: x <= y)]:
        value = body.get(key)
        if value is not None:
            if type(value) not in (int, float) or not 0 <= value <= 4102444800:
                fail('invalid_time_filter')
            if record.get('at') is None or not compare(record['at'], value):
                return False
    return True


def journal_logs(body):
    cursor = body.get('cursor') or {}
    journal = cursor.get('journal')
    if journal and (not isinstance(journal, str) or not re.fullmatch(r'[A-Za-z0-9;:=_-]{1,512}', journal)):
        fail('invalid_cursor')
    args = ['journalctl', '--unit=nginx.service', '--no-pager', '--output=json', '--lines=501']
    older = body.get('direction') == 'older'
    if journal:
        args += (['--reverse', '--cursor=' + journal] if older else ['--after-cursor=' + journal])
    code, output = command(args, okay=True)
    gap = code != 0
    if gap:
        _, output = command(['journalctl', '--unit=nginx.service', '--no-pager', '--output=json', '--lines=501'])
    entries = []
    for line in output.splitlines():
        try:
            row = json.loads(line)
            if row.get('__CURSOR') and row.get('__CURSOR') != journal:
                entries.append(row)
        except (ValueError, TypeError):
            continue
    if older:
        entries.reverse()
    dropped = max(0, len(entries) - 500)
    entries = entries[-500:]
    query = body.get('query', '')
    if not isinstance(query, str) or len(query) > 200:
        fail('invalid_query')
    if body.get('status') or body.get('ip'):
        fail('service_log_requires_text_time_filters')
    lines = [clean(row.get('MESSAGE', '')[:16384]) if isinstance(row.get('MESSAGE', ''), str) else '[non-text entry]' for row in entries]
    records = [{'format': 'service', 'status': None, 'ip': None, 'at': int(str(row.get('__REALTIME_TIMESTAMP', '0'))) / 1000000 if str(row.get('__REALTIME_TIMESTAMP', '')).isdigit() else None} for row in entries]
    selected = [(line, record) for line, record in zip(lines, records) if (not query or query.lower() in line.lower()) and log_matches(record, body)]
    return {'lines': [x[0] for x in selected], 'records': [x[1] for x in selected],
            'cursor': {'journal': entries[-1]['__CURSOR']} if entries else (cursor or None),
            'olderCursor': {'journal': entries[0]['__CURSOR']} if entries else (cursor or None),
            'gap': gap, 'dropped': dropped, 'hasOlder': len(entries) >= 500,
            'hasMore': dropped > 0, 'format': 'service'}


def logs(item, body):
    source = next((s for s in sources(item) if s['id'] == body.get('source')), None)
    if not source:
        fail('log_not_found')
    if source.get('_journal'):
        return journal_logs(body)
    cursor = body.get('cursor') or {}
    if not isinstance(cursor, dict):
        fail('invalid_cursor')
    path = source['_path']
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        s = os.fstat(fd)
        if not stat.S_ISREG(s.st_mode):
            fail('log_not_regular')
        file_id = str(s.st_dev) + ':' + str(s.st_ino)
        offset = cursor.get('offset', max(0, s.st_size - 65536))
        if not isinstance(offset, int) or offset < 0:
            fail('invalid_cursor')
        gap = bool(cursor and (cursor.get('file') != file_id or offset > s.st_size))
        if gap:
            offset = 0
        backwards = body.get('direction') == 'older'
        if backwards:
            end = min(offset, s.st_size)
            offset = max(0, end - 65536)
            size = end - offset
        else:
            size = 65536
        os.lseek(fd, offset, 0)
        raw = os.read(fd, size)
        if offset and (not cursor or backwards):
            split = raw.find(b'\n')
            if split >= 0:
                offset += split + 1
                raw = raw[split + 1:]
        cut = raw.rfind(b'\n')
        truncated = cut < 0 and len(raw) == size
        consumed = len(raw) if truncated or not raw else (cut + 1 if cut >= 0 else 0)
        text = raw[:consumed].decode('utf-8', 'replace')
        lines = [clean(x[:16384]) for x in text.splitlines()]
        query = body.get('query', '')
        if not isinstance(query, str) or len(query) > 200:
            fail('invalid_query')
        records = [parsed_log(line) for line in lines]
        selected = [(line, record) for line, record in zip(lines, records)
                    if (not query or query.lower() in line.lower()) and log_matches(record, body)]
        formats = {record['format'] for record in records}
        format_name = next(iter(formats)) if len(formats) == 1 else 'mixed'
        return {'lines': [x[0] for x in selected[:500]], 'records': [x[1] for x in selected[:500]],
                'unparsed': sum(record['format'] == 'text' for record in records),
                'dropped': max(0, len(selected) - 500), 'gap': gap,
                'truncated': truncated, 'cursor': {'file': file_id, 'offset': offset + consumed},
                'olderCursor': {'file': file_id, 'offset': offset}, 'hasOlder': offset > 0,
                'hasMore': offset + consumed < s.st_size, 'format': format_name}
    finally:
        os.close(fd)


def managed_tls_paths(policy_config, name, domain):
    profiles = policy_config.get('tlsProfiles', {})
    if not isinstance(name, str) or not re.fullmatch(r'[a-z][a-z0-9-]{0,39}', name):
        fail('invalid_tls_profile')
    profile = profiles.get(name) if isinstance(profiles, dict) else None
    if not isinstance(profile, dict):
        fail('invalid_tls_profile')
    domains = profile.get('domains', [])
    if not isinstance(domains, list) or not any(
            value == domain or (isinstance(value, str) and value.startswith('*.')
                and domain.partition('.')[2] == value[2:]) for value in domains):
        fail('tls_domain_not_approved')
    paths = []
    for key in ('certificate', 'privateKey'):
        raw = profile.get(key, '')
        if not isinstance(raw, str) or not re.fullmatch(r'/[A-Za-z0-9._/-]{1,250}', raw):
            fail('invalid_tls_path')
        trusted(Path(raw).parent)
        path = Path(raw).resolve(strict=True)
        if not any(path.is_relative_to(root) for root in ('/etc/letsencrypt/archive', '/etc/nginx/ssl', '/etc/ssl')):
            fail('invalid_tls_path')
        if not re.fullmatch(r'/[A-Za-z0-9._/-]{1,250}', str(path)) or not trusted(path).is_file():
            fail('invalid_tls_path')
        # The configured renewal path is retained after validating its current destination.
        paths.append(raw)
    return paths


NOTIFYVN_PATH = '/api/core/v1/notifyvn/events'
NOTIFYVN_PASS = 'proxy_pass_header X-Accel-Buffering;'


def app_routes(content):
    """Only used on the fixed, single-proxy templates we generate ourselves."""
    start = content.rindex('    location / {')
    end = content.index('    }', start) + 5
    stream = content[start:end].replace('location / {', 'location = ' + NOTIFYVN_PATH + ' {\n'
                                        '        proxy_buffering off;\n        ' + NOTIFYVN_PASS, 1)
    return content[:end] + '\n' + stream + content[end:]


def notifyvn_route(content, domain, port):
    """Match a literal app proxy without introducing a location that could bypass a site's ACLs."""
    # Only recognize simple, self-contained server blocks. Mask strings and comments
    # before counting braces. Never copy or interpolate a site's directives.
    tokens = re.compile(r'''"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\#[^\n]*''')
    source = tokens.sub(lambda m: ' ' * len(m[0]) if m[0][0] == '#' else 'x' * len(m[0]), content)
    if any(c in source for c in ('"', "'", '\\', '\ufffd')):
        return None
    matches = []
    for server in re.finditer(r'(?m)^[ \t]*server\s*\{((?:[^{}]|\{[^{}]*\})*)\}', source):
        block = server[1]
        names = re.findall(r'(?:^|[;}])\s*server_name\s+([^;]+);', block)
        if len(names) != 1 or not re.fullmatch(r'[a-zA-Z0-9.-]+', names[0].strip()):
            continue
        if domain and names[0].strip().lower() != domain:
            continue
        routes = []
        for route in re.finditer(r'(?:^|(?<=[;}]))\s*location\s+([^{};]+)\{([^{}]*)\}', block):
            prefix = route[1].split()
            exact = prefix[:1] == ['=']
            if exact and prefix[1:] != [NOTIFYVN_PATH]:
                continue
            if prefix[:1] in (['='], ['^~']):
                prefix = prefix[1:]
            if len(prefix) == 1 and prefix[0].startswith('/') and NOTIFYVN_PATH.startswith(prefix[0]):
                routes.append(((exact, len(prefix[0])), route))
        if not routes:
            continue
        route = max(routes, key=lambda pair: pair[0])[1]
        suffix = r'/?' if route[1].strip() == '/' else ''
        upstream = re.search(r'(?:^|;)\s*proxy_pass\s+http://(?:127\.0\.0\.1|localhost):'
                             + re.escape(str(port)) + suffix + r'\s*;', route[2])
        if not upstream:
            continue
        if re.search(r'\bproxy_pass_header\s+X-Accel-Buffering\s*;', route[2], re.I):
            matches.append(content)
            continue
        offset = server.start(1) + route.start(2) + upstream.end()
        matches.append(content[:offset] + ' ' + NOTIFYVN_PASS + content[offset:])
    if len(matches) > 1:
        fail('notifyvn_ambiguous_site')
    return matches[0] if matches else None


def apply_notifyvn(binary, site, original, candidate):
    if original == candidate:
        return 'current'
    if read(trusted(site)) != original or site.stat().st_nlink != 1:
        fail('notifyvn_site_changed')
    reloading = False
    try:
        write_config(site, candidate)
        command([binary, '-t'])
        reloading = True
        command([binary, '-s', 'reload'])
    except Exception:
        if read(trusted(site)) == candidate:
            write_config(site, original)
            if reloading:
                command([binary, '-t'])
                command([binary, '-s', 'reload'])
        raise
    return 'configured'


NGINX_SITES = {
    '/usr/sbin/nginx': (Path('/etc/nginx'), Path('/www/server/panel/vhost/nginx')),
    '/www/server/nginx/sbin/nginx': (Path('/www/server/nginx/conf'), Path('/www/server/panel/vhost/nginx')),
}


def setup_notifyvn(url, port):
    """Host-only install hook. Never expose as a web or SSH protocol action."""
    origin = urlsplit(url)
    direct = origin.scheme == 'http' and origin.hostname in ('localhost', '127.0.0.1')
    if (not direct and origin.scheme != 'https') or not origin.hostname or not 1 <= int(port) <= 65535:
        fail('notifyvn_invalid_origin')
    if os.geteuid() != 0:
        return 'requires-root'
    cfg = policy()
    if any(cfg.get(flag) is False for flag in ('autoProvision', 'config', 'existingConfig', 'service')):
        return 'disabled'
    matches = []
    for binary, roots in NGINX_SITES.items():
        if not Path(binary).is_file():
            continue
        trusted(binary)
        _, dump = command([binary, '-T'], limit=4194304)
        # A local pass_header would change inheritance of operator-defined
        # hide/pass lists. Do not silently override a custom header policy.
        sections = re.split(r'(?m)^# configuration file (/[^\n]+):[ \t]*\n', dump)
        for name, snippet in zip(sections[1::2], sections[2::2]):
            if 'proxy_pass' not in snippet or (not direct and origin.hostname not in snippet.lower()):
                continue
            path = Path(name).resolve(strict=True)
            if not any(root in path.parents for root in roots) or not path.is_file():
                continue
            if path.name in ('ismd5-standalone.conf', 'quangit-standalone.conf') or path.stat().st_size > MAX:
                continue
            original = read(trusted(path))
            candidate = notifyvn_route(original, None if direct else origin.hostname, port)
            if candidate is None:
                continue
            if re.search(r'\bproxy_ignore_headers\s+[^;]*X-Accel-Buffering', dump, re.I):
                return 'custom-header-policy'
            if candidate != original and re.search(r'\bproxy_(?:hide|pass)_header\s+(?!X-Accel-Buffering\s*;)', dump, re.I):
                return 'custom-header-policy'
            matches.append((binary, path, original, candidate))
    if not matches and direct:
        return 'direct'
    if len(matches) != 1:
        return 'no-unique-local-proxy'
    return apply_notifyvn(*matches[0])


def validate_site(data):
    cfg = policy()
    key, domain = data.get('key', ''), data.get('domain', '')
    if not isinstance(key, str) or not re.fullmatch(r'[a-z][a-z0-9-]{0,39}', key):
        fail('invalid_site')
    if not isinstance(domain, str) or len(domain) > 253 or not re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?', domain):
        fail('invalid_domain')
    upstream = cfg.get('upstreams', {}).get(data.get('upstream'))
    if not isinstance(upstream, str) or not re.fullmatch(r'https?://(?:127\.0\.0\.1|localhost|[a-z][a-z0-9-]*):[0-9]{1,5}', upstream):
        fail('upstream_not_approved')
    port, timeout, size = data.get('port', 80), data.get('timeout', 60), data.get('maxBodyMiB', 16)
    for value, low, high in [(port, 1, 65535), (timeout, 1, 300), (size, 1, 1024)]:
        if type(value) is not int or not low <= value <= high:
            fail('invalid_site_value')
    if port not in cfg.get('listenPorts', [80]):
        fail('port_not_approved')
    content = MARKER + 'server {\n    listen ' + str(port) + ';\n    server_name ' + domain + ';\n    add_header X-Nginx-Manager-Revision "' + digest([data, upstream, hashlib.sha256(Path(__file__).read_bytes()).hexdigest()]) + '" always;\n    client_max_body_size ' + str(size) + 'm;\n    location / {\n        proxy_pass ' + upstream + ';\n        proxy_read_timeout ' + str(timeout) + 's;\n        proxy_http_version 1.1;\n        proxy_hide_header X-Nginx-Manager-Revision;\n        proxy_set_header Host $host;\n        proxy_set_header Upgrade $http_upgrade;\n        proxy_set_header Connection "upgrade";\n    }\n}\n'
    if data['upstream'] == 'app':
        content = app_routes(content)
    if 'tlsProfile' in data:
        if port != 443:
            fail('invalid_tls_port')
        certificate, private_key = managed_tls_paths(cfg, data['tlsProfile'], domain)
        content = content.replace('    listen 443;\n',
            '    listen 443 ssl;\n    ssl_certificate ' + certificate + ';\n    ssl_certificate_key ' + private_key + ';\n', 1)
    return Path('/etc/nginx/conf.d/ismd5-managed-' + key + '.conf'), content



def https_domain(value):
    label = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
    if not isinstance(value, str) or len(value) > 253 or not re.fullmatch(
            '(?:' + label + r'\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?', value):
        fail('https_invalid_domain')
    return value


def https_name(domain):
    return 'ismd5-https-' + digest(https_domain(domain))[:24]


def https_paths(domain):
    name = https_name(domain)
    return (HTTPS_HOME / 'sites' / (name + '.json'),
            HTTPS_VHOSTS / ('ismd5-managed-' + name + '.conf'),
            HTTPS_HOME / 'config' / 'live' / name)


def https_rows():
    folder = HTTPS_HOME / 'sites'
    if not folder.exists():
        return []
    trusted(folder)
    rows = []
    for path in sorted(folder.glob('ismd5-https-*.json')):
        if len(rows) >= HTTPS_LIMIT:
            fail('https_site_limit')
        row = json.loads(read(trusted(path), 8192))
        if https_paths(row['domain'])[0] != path:
            fail('https_state_invalid')
        rows.append(row)
    return rows


def https_available(item):
    return (item['kind'] == 'system' and item['state'] == 'active' and
            item['capabilities'].get('write') and policy().get('managedHttps') is not False)


def https_status(item):
    available = bool(https_available(item))
    rows = https_rows() if item['kind'] == 'system' else []
    renewal_active = False
    if rows:
        _, timer = command(['systemctl', 'is-enabled', HTTPS_UNIT + '.timer'], okay=True)
        _, active = command(['systemctl', 'is-active', HTTPS_UNIT + '.timer'], okay=True)
        renewal_active = timer == 'enabled' and active == 'active'
    return {'version': 1, 'available': available, 'ready': available and os.access(CERTBOT, os.X_OK),
            'renewalActive': renewal_active, 'upstreams': sorted(policy().get('upstreams', {})) if available else [],
            'items': [{key: row.get(key) for key in
                       ('domain', 'upstream', 'expiresAt', 'lastCheckedAt', 'result', 'failure')} for row in rows]}


def https_plan(item, action, params):
    if not isinstance(params, dict) or set(params) != ({'domain', 'upstream'} if action == 'https-issue' else {'domain'}):
        fail('invalid_input')
    if not https_available(item):
        fail('https_unavailable')
    if not os.access(CERTBOT, os.X_OK):
        fail('https_certbot_required')
    if not item.get('test', {}).get('valid'):
        fail('current_configuration_invalid')
    domain = https_domain(params['domain'])
    record, path, _ = https_paths(domain)
    row = json.loads(read(trusted(record), 8192)) if record.exists() else None
    if row and row.get('domain') != domain:
        fail('https_state_invalid')
    if action == 'https-renew':
        if not row or not row.get('expiresAt'):
            fail('https_not_found')
        return {'domain': domain}
    upstream = params['upstream']
    if not isinstance(upstream, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', upstream):
        fail('upstream_not_approved')
    address = policy().get('upstreams', {}).get(upstream)
    if not isinstance(address, str) or not re.fullmatch(r'https?://(?:127\.0\.0\.1|localhost|[a-z][a-z0-9-]*):[0-9]{1,5}', address):
        fail('upstream_not_approved')
    if row and (row.get('expiresAt') or row.get('upstream') != upstream):
        fail('https_site_exists')
    if not row and len(https_rows()) >= HTTPS_LIMIT:
        fail('https_site_limit')
    trusted(path, missing=True)
    marker = HTTPS_MARKER + ' ' + domain + '\n'
    if path.exists() and not read(path).startswith(marker):
        fail('https_site_exists')
    _, dump = command([item['binary'], '-T', '-c', item['config']], limit=1048576)
    sections = re.split(r'(?m)^# configuration file ([^\n]+):[ \t]*\n', dump)
    for name, content in zip(sections[1::2], sections[2::2]):
        if name == str(path):
            continue
        content = re.sub(r'(?m)^[ \t]*#[^\n]*', '', content)
        names = [name.lower().strip('"\'').rstrip('.') for group in
                 re.findall(r'(?:^|[;{}])\s*server_name\s+([^;]+);', content, re.M) for name in group.split()]
        if domain in names:
            fail('https_site_exists')
    return {'domain': domain, 'upstream': upstream, 'address': address}


def https_config(domain, address=None, *, app=False):
    _, _, lineage = https_paths(domain)
    header = HTTPS_MARKER + ' ' + domain + '\n'
    route = f'return 301 https://{domain}$request_uri;' if address else 'return 404;'
    acme = f"""server {{
    listen 80;
    listen [::]:80;
    server_name {domain};
    location ^~ /.well-known/acme-challenge/ {{
        root {HTTPS_WEBROOT};
        default_type text/plain;
        try_files $uri =404;
    }}
    location / {{ {route} }}
}}
"""
    if address is None:
        return header + acme
    connection = '$qhttps_' + https_name(domain).rsplit('-', 1)[-1]
    content = header + acme + f"""map $http_upgrade {connection} {{
    default upgrade;
    '' close;
}}
server {{
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name {domain};
    ssl_certificate {lineage / 'fullchain.pem'};
    ssl_certificate_key {lineage / 'privkey.pem'};
    ssl_protocols TLSv1.2 TLSv1.3;
    location / {{
        proxy_pass {address};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection {connection};
    }}
}}
"""
    return app_routes(content) if app else content


def https_dirs():
    for path in (HTTPS_HOME, *(HTTPS_HOME / name for name in ('sites', 'config', 'work', 'logs'))):
        trusted(path, missing=True)
        path.mkdir(parents=True, mode=0o700, exist_ok=True)
        trusted(path)
    challenge = HTTPS_WEBROOT / '.well-known' / 'acme-challenge'
    old_mask = os.umask(0o022)
    try:
        for path in (HTTPS_WEBROOT, challenge.parent, challenge):
            trusted(path, missing=True)
            path.mkdir(parents=True, mode=0o755, exist_ok=True)
            trusted(path)
    finally:
        os.umask(old_mask)
    return challenge


def https_reload(item):
    if not test_config(item)['valid']:
        fail('https_configuration_invalid')
    command(['systemctl', 'reload', 'nginx'])
    origin_probes()


def https_challenge(domain, folder):
    token = os.urandom(24).hex()
    file = folder / token
    write_config(file, token)
    try:
        for _ in range(5):
            code, result = command(['curl', '--noproxy', '*', '--silent', '--fail', '--max-time', '2',
                                    '--header', 'Host: ' + domain,
                                    'http://127.0.0.1/.well-known/acme-challenge/' + token], timeout=3, okay=True)
            if code == 0 and result == token:
                return
            time.sleep(1)
        fail('https_challenge_not_served')
    finally:
        file.unlink(missing_ok=True)


def https_certbot(action, domain):
    config = HTTPS_HOME / 'cli.ini'
    trusted(config, missing=True)
    if not config.exists():
        write_config(config, '# Managed by ISMD5 Nginx Manager\n')
    args = [CERTBOT, 'certonly' if action == 'https-issue' else 'renew', '--non-interactive',
            '--config', str(config), '--config-dir', str(HTTPS_HOME / 'config'),
            '--work-dir', str(HTTPS_HOME / 'work'), '--logs-dir', str(HTTPS_HOME / 'logs'),
            '--no-directory-hooks', '--cert-name', https_name(domain)]
    if action == 'https-issue':
        args += ['--webroot', '-w', str(HTTPS_WEBROOT), '-d', domain, '--agree-tos',
                 '--register-unsafely-without-email', '--keep-until-expiring']
    mask = os.umask(0o022)
    try:
        code, output = command(args, timeout=150, okay=True)
    finally:
        os.umask(mask)
    if code:
        output = output.lower()
        if 'ratelimited' in output or 'too many' in output:
            fail('https_rate_limited')
        if any(message in output for message in ('dns problem', 'unauthorized', 'timeout during connect',
                                                  'connection refused', 'invalid response', 'challenge failed')):
            fail('https_acme_validation_failed')
        fail('https_certbot_failed')


def https_certificate(domain):
    _, _, lineage = https_paths(domain)
    cert = lineage / 'cert.pem'
    trusted(cert.parent)
    resolved = cert.resolve(strict=True)
    if not resolved.is_relative_to(HTTPS_HOME / 'config' / 'archive' / https_name(domain)):
        fail('https_state_invalid')
    pem = read(trusted(resolved), 32768)
    _, date = command(['/usr/bin/openssl', 'x509', '-in', str(resolved), '-noout', '-enddate'])
    expiry = datetime.datetime.strptime(date.removeprefix('notAfter='), '%b %d %H:%M:%S %Y %Z')
    return hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).hexdigest(), expiry.replace(tzinfo=datetime.timezone.utc).timestamp()


def https_verify(domain, fingerprint):
    context = ssl.create_default_context()
    for _ in range(5):
        try:
            with socket.create_connection(('127.0.0.1', 443), timeout=2) as raw:
                with context.wrap_socket(raw, server_hostname=domain) as tls:
                    if hashlib.sha256(tls.getpeercert(binary_form=True)).hexdigest() == fingerprint:
                        return
        except OSError:
            pass
        time.sleep(1)
    fail('https_served_certificate_mismatch')


def https_timer():
    for suffix, content in (
        ('.service', f'[Service]\nType=oneshot\nUMask=0022\nTimeoutStartSec=3h\nExecStart=/usr/bin/python3 {INSTALLED} --renew-https\n'),
        ('.timer', '[Timer]\nOnCalendar=*-*-* 03,15:20:00\nPersistent=true\nRandomizedDelaySec=30m\n'
                   '[Install]\nWantedBy=timers.target\n'),
    ):
        path = HTTPS_UNITS / (HTTPS_UNIT + suffix)
        trusted(path, missing=True)
        if path.exists() and not read(path).startswith(HTTPS_MARKER + '\n'):
            fail('https_timer_conflict')
        write_config(path, HTTPS_MARKER + '\n' + content)
    command(['systemctl', 'daemon-reload'])
    command(['systemctl', 'enable', '--now', HTTPS_UNIT + '.timer'])
    command(['systemctl', 'is-active', '--quiet', HTTPS_UNIT + '.timer'])


def https_issue(item, params):
    domain = params['domain']
    record, path, _ = https_paths(domain)
    challenge = https_dirs()
    https_timer()
    previous = read(trusted(path)) if path.exists() else None
    if os_info().get('ID') == 'almalinux':
        prepare_selinux()
        command(['restorecon', '-R', str(HTTPS_WEBROOT)])
    row = {'domain': domain, 'upstream': params['upstream']}
    candidate = https_config(domain, params['address'], app=params['upstream'] == 'app')
    save(record, {**row, 'lastCheckedAt': time.time(), 'result': 'https_pending'})
    try:
        if previous != candidate:
            write_config(path, https_config(domain))
            https_reload(item)
            https_challenge(domain, challenge)
        https_certbot('https-issue', domain)
        fingerprint, expiry = https_certificate(domain)
        write_config(path, candidate)
        https_reload(item)
        https_verify(domain, fingerprint)
        save(record, {**row, 'fingerprint': fingerprint, 'expiresAt': expiry,
                      'lastCheckedAt': time.time(), 'result': 'https_issued'})
    except Exception as error:
        if previous is None:
            path.unlink(missing_ok=True)
        else:
            write_config(path, previous)
        try:
            https_reload(item)
        except Exception:
            fail('rollback_requires_attention')
        save(record, {**row, 'lastCheckedAt': time.time(), 'result': 'https_issue_failed',
                      'failure': https_error(error)})
        raise


def https_error(error):
    value = str(error)
    return value if isinstance(error, ValueError) and re.fullmatch(r'https_[a-z_]+', value) else 'https_host_failed'


def https_renew_site(item, row):
    domain = row['domain']
    record, path, _ = https_paths(domain)
    try:
        if not path.is_file() or not read(trusted(path)).startswith(HTTPS_MARKER + ' ' + domain + '\n'):
            fail('https_site_missing')
        https_certbot('https-renew', domain)
        fingerprint, expiry = https_certificate(domain)
        changed = row.get('fingerprint') != fingerprint
        if changed:
            https_reload(item)
        try:
            https_verify(domain, fingerprint)
        except ValueError:
            if changed:
                raise
            https_reload(item)
            https_verify(domain, fingerprint)
        save(record, {**row, 'fingerprint': fingerprint, 'expiresAt': expiry,
                      'lastCheckedAt': time.time(), 'result': 'https_renewed' if changed else 'https_current',
                      'failure': None})
    except Exception as error:
        save(record, {**row, 'lastCheckedAt': time.time(), 'result': 'https_renewal_failed',
                      'failure': https_error(error)})
        raise


def https_renew_all():
    trusted(INSTALLED)
    if os.geteuid() != 0 or Path(__file__).resolve() != INSTALLED:
        fail('helper_not_installed')
    with contextlib.ExitStack() as stack:
        for name in ('/tmp/quangit-deploy.lock', str(state() / 'mutation.lock')):
            lock = stack.enter_context(open(name, 'a'))
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        item = instance('system')
        if item['state'] != 'active' or not item.get('test', {}).get('valid'):
            fail('https_unavailable')
        failed = 0
        for row in https_rows():
            if row.get('expiresAt'):
                try:
                    https_renew_site(item, row)
                except Exception:
                    failed += 1
    return failed


def existing_config(item, params):
    if not isinstance(params, dict) or set(params) != {'file', 'revision', 'content'}:
        fail('invalid_configuration')
    file_id, revision, candidate = params['file'], params['revision'], params['content']
    if not isinstance(file_id, str) or not re.fullmatch(r'[a-f0-9]{24}', file_id):
        fail('invalid_configuration')
    if not isinstance(revision, str) or not re.fullmatch(r'[a-f0-9]{64}', revision):
        fail('invalid_configuration')
    if not isinstance(candidate, str) or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', candidate) or len(candidate.encode()) > 65536:
        fail('invalid_configuration')
    entry = next((f for f in config_files(item) if f['id'] == file_id), None)
    if not entry or not entry['writable']:
        fail('configuration_not_owned')
    target = trusted(entry['path'])
    previous = read(target)
    if digest(previous) != revision:
        fail('preview_stale')
    if clean(previous) != previous:
        fail('redacted_configuration')
    return {'path': str(target), 'previous': previous, 'candidate': candidate, 'existingConfig': True}


def config_target(data, item):
    target = Path(data['path'])
    if data.get('existingConfig'):
        if item['kind'] != 'system' or policy().get('existingConfig') is not True:
            fail('config_not_enabled')
        if not target.is_absolute() or not any(target.is_relative_to(root) for root in config_roots(item)) or target.resolve() != target:
            fail('configuration_not_owned')
        trusted(target)
    elif target.parent != Path('/etc/nginx/conf.d') or not target.name.startswith('ismd5-managed-'):
        fail('configuration_not_owned')
    return target


def worker_ids(item):
    _, master = command(['systemctl', 'show', 'nginx', '--property=MainPID', '--value'], okay=True)
    if not master.isdigit() or int(master) == 0:
        return set()
    children = Path('/proc') / master / 'task' / master / 'children'
    try:
        ids = children.read_text().split()[:128]
        return {pid for pid in ids if b'nginx: worker process' in (Path('/proc') / pid / 'cmdline').read_bytes()}
    except (FileNotFoundError, ProcessLookupError):
        return set()


def config_postflight(item, candidate, existing, before):
    if not existing:
        if candidate is not None:
            route_check(candidate)
        if policy().get('probes'):
            origin_probes()
        return
    # nginx -t plus a successful signal does not establish that new workers loaded.
    end = time.monotonic() + 15
    while time.monotonic() < end:
        _, active = command(['systemctl', 'is-active', 'nginx'], okay=True)
        if active != 'active':
            fail('configuration_postflight_failed')
        if worker_ids(item) - before:
            break
        time.sleep(0.25)
    else:
        fail('configuration_postflight_failed')
    origin_probes()
    blocklist_postflight(candidate)


def blocklist_probe(candidate):
    if not candidate or not candidate.startswith('# URL Blocklist managed site '):
        return None
    marker = re.match(r'\A# URL Blocklist managed site ([a-z0-9.-]{1,253})\n# URL Blocklist revision (0|[1-9][0-9]{0,15})\n', candidate)
    if not marker:
        fail('invalid_blocklist_probe')
    site, revision = marker.groups()
    for approved in policy().get('probes', [])[:4]:
        if not isinstance(approved, dict) or set(approved) != {'url', 'resolve'}:
            continue
        if not isinstance(approved['url'], str) or not isinstance(approved['resolve'], str):
            continue
        url = urlsplit(approved['url'])
        if url.scheme != 'https' or not re.fullmatch(re.escape(site) + r'(?::[0-9]{1,5})?', url.netloc):
            continue
        try:
            port = url.port or 443
        except ValueError:
            continue
        if approved['resolve'] != f'{site}:{port}:127.0.0.1':
            continue
        suffix = hashlib.sha256(site.encode()).hexdigest()[:20]
        return (f'https://{site}:{port}/.well-known/url-blocklist-probe/{suffix}', approved['resolve'], revision)
    fail('blocklist_probe_target_not_approved')


def blocklist_postflight(candidate):
    probe = blocklist_probe(candidate)
    if not probe:
        return
    _, _, revision = probe
    end, stable = time.monotonic() + 15, 0
    while time.monotonic() < end:
        worker = blocklist_worker(probe)
        verified = worker is not None and worker['revision'] == int(revision) and worker['blocked']
        stable = stable + 1 if verified else 0
        if stable >= 3:
            return
        time.sleep(0.25)
    fail('blocklist_postflight_failed')


def blocklist_worker(probe):
    base, resolve, _ = probe
    common = ['curl', '--silent', '--max-time', '2', '--resolve', resolve, '--dump-header', '-',
              '--output', '/dev/null', '--write-out', '\n%{http_code}']
    ready_code, ready = command(common + [base + '/ready'], timeout=3, okay=True)
    block_code, blocked = command(common + [base + '/blocked?verify=1'], timeout=3, okay=True)
    if ready_code or block_code:
        return None
    observed = re.findall(r'^X-URL-Blocklist-Revision:[ \t]+(0|[1-9][0-9]{0,15})[ \t\r]*$', ready, re.I | re.M)
    return {
        'revision': int(observed[0]) if ready.endswith('\n200') and len(observed) == 1 else None,
        'blocked': blocked.endswith('\n403'),
    }


def blocklist_bootstrap_site():
    cfg = policy()
    site = cfg.get('urlBlocklistBootstrap')
    if site is None or site is False:
        return None
    if not isinstance(site, str) or len(site) > 253 or not re.fullmatch(
            r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+', site):
        fail('invalid_blocklist_bootstrap_policy')
    if len(blocklist_config_path(site).name) > 255:
        fail('invalid_blocklist_bootstrap_policy')
    return site if cfg.get('config') is True and cfg.get('existingConfig') is True else None


def blocklist_config_path(site):
    return Path('/etc/nginx/conf.d') / ('ismd5-url-blocklist-' + site + '.conf')


def blocklist_copy_path(site):
    return state() / ('url-blocklist-' + hashlib.sha256(site.encode()).hexdigest() + '.verified')


def blocklist_content_for(site, content):
    return bool(content and content.startswith('# URL Blocklist managed site ' + site + '\n')
                and blocklist_probe(content))


def retain_blocklist(target, candidate):
    if not target.name.startswith('ismd5-url-blocklist-'):
        return
    site = blocklist_bootstrap_site()
    if not site or target != blocklist_config_path(site):
        return
    retained = blocklist_copy_path(site)
    trusted(retained, missing=True)
    if blocklist_content_for(site, candidate):
        save(retained, {'site': site, 'content': candidate, 'digest': digest(candidate)})
    else:
        retained.unlink(missing_ok=True)


def blocklist_counter_path(site):
    return state() / ('url-blocklist-counter-' + hashlib.sha256(site.encode()).hexdigest() + '.counts')


def blocklist_counter_snapshot(site):
    path = trusted(blocklist_counter_path(site), missing=True)
    if path.exists():
        return json.loads(read(path, 16384))
    return {'asOf': 0, 'hours': {}}


def blocklist_count_datagram(message, suffix, now):
    match = re.fullmatch(rb'<[0-9]{1,3}>[A-Z][a-z]{2} [ 0-9][0-9] [0-9:]{8} qblock: blocklist_count ([a-f0-9]{20}) ([0-9]{10,11})[.][0-9]{3}', message)
    if not match or match[1] != suffix:
        return None
    seen = int(match[2])
    return seen // 3600 if now - 600 <= seen <= now + 5 else None


def collect_blocklist():
    site = blocklist_bootstrap_site()
    if not site or os.environ.get('LISTEN_PID') != str(os.getpid()) or os.environ.get('LISTEN_FDS') != '1':
        fail('blocklist_counter_disabled')
    path = blocklist_counter_path(site)
    suffix = hashlib.sha256(site.encode()).hexdigest()[:20].encode()
    hours = blocklist_counter_snapshot(site)['hours']
    with socket.socket(fileno=3) as receiver:
        if receiver.family != socket.AF_UNIX or receiver.type != socket.SOCK_DGRAM:
            fail('blocklist_counter_socket')
        save_at = time.monotonic()
        while True:
            remaining = save_at - time.monotonic()
            if remaining <= 0:
                now = time.time()
                cutoff = int(now) // 3600 - 167
                hours = {key: count for key, count in hours.items() if int(key) >= cutoff}
                save(path, {'asOf': int(now), 'hours': hours})
                save_at = time.monotonic() + 15
                continue
            receiver.settimeout(remaining)
            try:
                event = receiver.recv(128)
            except socket.timeout:
                continue
            hour = blocklist_count_datagram(event, suffix, time.time())
            if hour is not None:
                key = str(hour)
                hours[key] = hours.get(key, 0) + 1


def read_blocklist_counter(body):
    site = blocklist_bootstrap_site()
    if not site or body != {'site': site}:
        fail('blocklist_counter_disabled')
    try:
        counter = blocklist_counter_snapshot(site)
    except (ValueError, OSError):
        counter = {'asOf': 0, 'hours': {}}
    configuration = {'state': 'unavailable'}
    try:
        path = trusted(blocklist_config_path(site), missing=True)
        if not path.exists():
            configuration = {'state': 'missing'}
        else:
            content = read(path, 65536)
            probe = blocklist_probe(content) if content.startswith('# URL Blocklist managed site ' + site + '\n') else None
            if probe:
                worker = blocklist_worker(probe)
                configuration = {
                    'state': 'observed',
                    'digest': digest(content),
                    'revision': int(probe[2]),
                    'worker': worker,
                }
            else:
                configuration = {'state': 'invalid'}
    except (ValueError, OSError, subprocess.SubprocessError):
        pass
    return {**counter, 'configuration': {**configuration, 'checkedAt': int(time.time())}}


def bootstrap_blocklist(body):
    if os.geteuid() != 0:
        fail('blocklist_bootstrap_requires_root')
    if set(body) != {'release'} or body['release'] != release_sha():
        fail('host_release_changed')
    site = blocklist_bootstrap_site()
    if not site:
        return {'status': 'disabled'}
    try:
        with contextlib.ExitStack() as locks:
            for name in ('/tmp/quangit-deploy.lock', str(state() / 'mutation.lock')):
                f = locks.enter_context(open(name, 'a'))
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if body['release'] != release_sha() or blocklist_bootstrap_site() != site:
                fail('host_release_changed')
            item = instance('system')
            if not item['capabilities'].get('write'):
                return {'status': 'unsupported'}
            target = trusted(blocklist_config_path(site), missing=True)
            retained = trusted(blocklist_copy_path(site), missing=True)
            if target.exists():
                if not retained.exists() and item['state'] == 'active':
                    content = read(target, 65536)
                    if blocklist_content_for(site, content):
                        blocklist_postflight(content)
                        retain_blocklist(target, content)
                return {'status': 'present'}
            if not retained.exists():
                return {'status': 'unseeded'}
            backup = json.loads(read(retained))
            if not isinstance(backup, dict):
                fail('invalid_blocklist_bootstrap_copy')
            candidate = backup.get('content')
            if backup.get('site') != site or not isinstance(candidate, str) or len(candidate.encode()) > 65536 or (
                    backup.get('digest') != digest(candidate) or not blocklist_content_for(site, candidate)):
                fail('invalid_blocklist_bootstrap_copy')
            active = item['state'] == 'active'
            before = worker_ids(item) if active else set()
            if active and not before:
                fail('configuration_postflight_failed')
            if active:
                origin_probes()
            try:
                write_config(target, candidate)
                if not test_config(item)['valid']:
                    fail('configuration_test_failed')
                if active:
                    command(['systemctl', 'reload', 'nginx'])
                    config_postflight(item, candidate, True, before)
                    return {'status': 'restored'}
                return {'status': 'restored_config'}
            except Exception:
                target.unlink(missing_ok=True)
                if active:
                    # The running generation may have loaded the candidate. Re-admit the
                    # prior state if it is still testable before reporting the failure.
                    if test_config(item)['valid']:
                        command(['systemctl', 'reload', 'nginx'], okay=True)
                raise
    except BlockingIOError:
        return {'status': 'busy'}


def origin_probes():
    probes = policy().get('probes', [])[:4]
    if not probes:
        fail('configuration_probe_required')
    commands = []
    for probe in probes:
        args = ['curl', '--fail', '--silent', '--max-time', '8', '--output', '/dev/null']
        if isinstance(probe, str) and re.fullmatch(r'https?://127\.0\.0\.1:[0-9]{1,5}/[A-Za-z0-9/._-]*', probe):
            args += [probe]
        elif isinstance(probe, dict) and set(probe) == {'url', 'resolve'}:
            url, resolve = probe['url'], probe['resolve']
            if not isinstance(url, str) or not isinstance(resolve, str) or not re.fullmatch(r'https://[a-z0-9.-]+(?::[0-9]{1,5})?/[A-Za-z0-9/._-]*', url):
                fail('invalid_probe_policy')
            if not re.fullmatch(r'[a-z0-9.-]+:[0-9]{1,5}:127\.0\.0\.1', resolve):
                fail('invalid_probe_policy')
            args += ['--resolve', resolve, '--write-out', '%{http_code}', url]
        else:
            fail('invalid_probe_policy')
        commands.append((args, isinstance(probe, dict)))
    end, stable = time.monotonic() + 20, 0
    while time.monotonic() < end:
        passed = True
        for args, exact_status in commands:
            try:
                code, result = command(args, timeout=10, okay=True)
                passed = passed and code == 0 and (not exact_status or result == '200')
            except ValueError:
                passed = False
        stable = stable + 1 if passed else 0
        if stable >= 3:
            return
        time.sleep(0.5)
    fail('configuration_postflight_failed')


def cloudflare_real_ip_policy(cfg):
    value = cfg.get('cloudflareRealIp')
    if value is None or value is False:
        return None
    if (not isinstance(value, dict) or set(value) != {'domain', 'file'}
            or not isinstance(value['file'], str) or len(value['file']) > 512
            or not re.fullmatch(r'/[a-zA-Z0-9._/-]+\.conf', value['file'])
            or cfg.get('existingConfig') is not True or cfg.get('config') is not True):
        fail('cloudflare_real_ip_policy_invalid')
    return https_domain(value['domain']), Path(value['file'])


def cloudflare_real_ip_include(payload):
    if not isinstance(payload, dict) or payload.get('success') is not True or not isinstance(payload.get('result'), dict):
        fail('cloudflare_ip_feed_invalid')
    ranges = []
    for version in (4, 6):
        values = payload['result'].get(f'ipv{version}_cidrs')
        if not isinstance(values, list) or not 1 <= len(values) <= 256:
            fail('cloudflare_ip_feed_invalid')
        try:
            networks = [ipaddress.ip_network(line) for line in values if isinstance(line, str)]
        except ValueError:
            fail('cloudflare_ip_feed_invalid')
        if len(networks) != len(values) or any(
                n.version != version or not n.is_global or n.prefixlen < (8 if version == 4 else 16) for n in networks):
            fail('cloudflare_ip_feed_invalid')
        ranges.extend(sorted(set(networks)))
    return (CLOUDFLARE_REAL_IP_MARKER + '\n' + ''.join(f'set_real_ip_from {n};\n' for n in ranges)
            + 'real_ip_header CF-Connecting-IP;\nreal_ip_recursive off;\n')


def fetch_cloudflare_real_ip_include():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(CLOUDFLARE_IPS, timeout=8) as response:
            if response.geturl() != CLOUDFLARE_IPS:
                fail('cloudflare_ip_feed_redirect')
            raw = response.read(16385)
        if len(raw) > 16384:
            fail('cloudflare_ip_feed_invalid')
        return cloudflare_real_ip_include(json.loads(raw))
    except (OSError, json.JSONDecodeError, UnicodeError):
        fail('cloudflare_ip_feed_unavailable')


def cloudflare_real_ip_vhost(content, domain, include):
    # Recognize the standalone and migrated vhost layout. Leave ambiguous,
    # shared or custom proxy policies to Nginx Manager's normal config workflow.
    blocks = []
    for opening in re.finditer(r'(?m)^server[ \t]*\{[ \t]*\n', content):
        closing = re.search(r'(?m)^\}[ \t]*(?:#.*)?$', content[opening.end():])
        if not closing:
            fail('cloudflare_real_ip_vhost_unsupported')
        end = opening.end() + closing.start()
        block = content[opening.end():end]
        names = re.findall(r'(?m)^([ \t]+)server_name[ \t]+([^;\n]+);', block)
        if any(domain in name.split() for _, name in names) and re.search(r'\bproxy_pass[ \t]+', block):
            if len(names) != 1 or names[0][1].strip() != domain:
                fail('cloudflare_real_ip_vhost_unsupported')
            blocks.append((opening.end(), end, block, names[0][0]))
    if len(blocks) != 1:
        fail('cloudflare_real_ip_vhost_unsupported')
    start, end, block, indent = blocks[0]
    forwarded = list(re.finditer(r'(?im)^([ \t]+)proxy_set_header[ \t]+X-Forwarded-For[ \t]+([^;\n]+);[ \t]*$', block))
    if (len(forwarded) != 1 or forwarded[0][1] != indent
            or forwarded[0][2].strip() not in ('$proxy_add_x_forwarded_for', '$remote_addr')
            or re.search(r'(?m)^[ \t]*(?:set_real_ip_from|real_ip_header|real_ip_recursive)[ \t]+', block)):
        fail('cloudflare_real_ip_vhost_conflict')
    header = forwarded[0]
    managed = f'{indent}include {include};\n'
    if block.count(managed) > 1 or (str(include) in block and managed not in block):
        fail('cloudflare_real_ip_vhost_conflict')
    prefix = '' if managed in block else managed
    block = block[:header.start()] + prefix + indent + 'proxy_set_header X-Forwarded-For $remote_addr;' + block[header.end():]
    return content[:start] + block + content[end:]


def cloudflare_real_ip_target(content, include):
    # Only adopt the old managed file for this exact domain digest. Keep its
    # path and marker so a rollback can still use the previous helper.
    if not include.name.startswith('ismd5-cloudflare-real-ip-'):
        return include, CLOUDFLARE_REAL_IP_MARKER
    legacy = include.with_name(include.name.replace('ismd5-', 'quangit-', 1))
    if str(legacy) not in content:
        return include, CLOUDFLARE_REAL_IP_MARKER
    if (str(include) in content or content.count(str(legacy)) != 1
            or not re.search(r'(?m)^[ \t]+include ' + re.escape(str(legacy)) + r';$', content)):
        fail('cloudflare_real_ip_vhost_conflict')
    return trusted(legacy), LEGACY_REAL_IP_MARKER


def apply_cloudflare_real_ip(item, domain, vhost, include, receipt):
    _, dump = command([item['binary'], '-T', '-c', item['config']], limit=1048576)
    if f'# configuration file {vhost}:' not in dump.splitlines():
        fail('cloudflare_real_ip_vhost_not_loaded')
    old_config = read(vhost, 65536)
    include, marker = cloudflare_real_ip_target(old_config, include)
    new_config = cloudflare_real_ip_vhost(old_config, domain, include)
    if new_config.count(str(include)) != 1:
        fail('cloudflare_real_ip_vhost_conflict')
    old_ranges = read(include, 16384) if include.exists() else None
    if old_ranges is not None and not old_ranges.startswith(marker + '\n'):
        fail('cloudflare_real_ip_include_conflict')
    new_ranges = fetch_cloudflare_real_ip_include().replace(CLOUDFLARE_REAL_IP_MARKER, marker, 1)
    digests = {'site': domain, 'vhost': digest(new_config), 'ranges': digest(new_ranges)}
    if old_config == new_config and old_ranges == new_ranges and receipt.exists() and json.loads(read(receipt)) == digests:
        return 'current'
    previous_workers = worker_ids(item)
    if not previous_workers:
        fail('configuration_postflight_failed')
    origin_probes()
    try:
        if old_ranges != new_ranges:
            write_config(include, new_ranges)
        if old_config != new_config:
            write_config(vhost, new_config)
        if not test_config(item)['valid']:
            fail('configuration_test_failed')
        command(['systemctl', 'reload', 'nginx'])
        config_postflight(item, new_config, True, previous_workers)
        save(receipt, digests)
    except Exception:
        if old_config != new_config:
            write_config(vhost, old_config)
        if old_ranges is None:
            include.unlink(missing_ok=True)
        elif old_ranges != new_ranges:
            write_config(include, old_ranges)
        if test_config(item)['valid']:
            command(['systemctl', 'reload', 'nginx'])
        raise
    return 'applied'


def refresh_cloudflare_real_ip():
    if os.geteuid() != 0 or Path(__file__).resolve() != INSTALLED:
        fail('cloudflare_real_ip_requires_installed_helper')
    trusted(INSTALLED)
    selection = cloudflare_real_ip_policy(policy())
    if selection is None:
        return 'disabled'
    path = '/tmp/quangit-deploy.lock'
    with os.fdopen(os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600), 'a') as deploy_lock:
        stat_info = os.fstat(deploy_lock.fileno())
        if stat_info.st_uid != 0 or not stat.S_ISREG(stat_info.st_mode):
            fail('cloudflare_real_ip_invalid_lock')
        fcntl.flock(deploy_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with open(trusted(state() / 'mutation.lock', missing=True), 'a') as mutation:
            fcntl.flock(mutation, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if selection != cloudflare_real_ip_policy(policy()):
                fail('cloudflare_real_ip_policy_changed')
            domain, vhost = selection
            item = instance('system')
            if item['state'] != 'active' or not item['capabilities'].get('write'):
                fail('cloudflare_real_ip_unavailable')
            config_target({'path': str(vhost), 'existingConfig': True}, item)
            key = digest(domain)[:20]
            include = trusted(Path('/etc/nginx') / f'ismd5-cloudflare-real-ip-{key}.inc', missing=True)
            receipt = trusted(state() / f'cloudflare-real-ip-{key}.applied', missing=True)
            return apply_cloudflare_real_ip(item, domain, vhost, include, receipt)


def retire_legacy_real_ip_timer(service, timer):
    # Never stop a user-managed timer, a different ExecStart, or a unit with overrides.
    for suffix, template in (('.service', service), ('.timer', timer)):
        name = LEGACY_REAL_IP_UNIT + suffix
        path = HTTPS_UNITS / name
        if not path.is_file() or path.is_symlink():
            return
        expected = template.replace('ISMD5', 'QuangIT')
        if read(trusted(path), 8192) != expected:
            return
        code, extra = command(['systemctl', 'show', name, '--property=DropInPaths', '--value'], okay=True)
        if code or extra.strip():
            return
    old = LEGACY_REAL_IP_UNIT + '.timer'
    if (command(['systemctl', 'is-enabled', old], okay=True)[0] == 0
            or command(['systemctl', 'is-active', old], okay=True)[0] == 0):
        command(['systemctl', 'disable', '--now', old])


def cloudflare_real_ip_timer():
    service = (CLOUDFLARE_REAL_IP_MARKER + '\n[Unit]\nDescription=Refresh Cloudflare client IP trust for ISMD5 Nginx\n'
               'After=network-online.target nginx.service\nWants=network-online.target\n\n[Service]\n'
               f'Type=oneshot\nUMask=0077\nTimeoutStartSec=90\nExecStart=/usr/bin/python3 {INSTALLED} --cloudflare-real-ip\n')
    timer = (CLOUDFLARE_REAL_IP_MARKER + '\n[Unit]\nDescription=Refresh ISMD5 Cloudflare IP ranges\n\n'
             '[Timer]\nOnActiveSec=2min\nOnCalendar=*-*-* 0/6:00:00\nPersistent=true\n\n'
             '[Install]\nWantedBy=timers.target\n')
    changed = False
    for suffix, content in (('.service', service), ('.timer', timer)):
        path = trusted(HTTPS_UNITS / (CLOUDFLARE_REAL_IP_UNIT + suffix), missing=True)
        current = read(path) if path.exists() else None
        if current is not None and not current.startswith(CLOUDFLARE_REAL_IP_MARKER + '\n'):
            fail('cloudflare_real_ip_unit_conflict')
        if current != content:
            write_config(path, content)
            changed = True
    if changed:
        command(['systemctl', 'daemon-reload'])
    command(['systemctl', 'enable', '--now', CLOUDFLARE_REAL_IP_UNIT + '.timer'])
    command(['systemctl', 'is-active', '--quiet', CLOUDFLARE_REAL_IP_UNIT + '.timer'])
    retire_legacy_real_ip_timer(service, timer)


def dnf_packages(item, action):
    try:
        import dnf
    except ImportError:
        fail('dnf_python_unavailable')
    with dnf.Base() as base:
        base.conf.read()
        base.conf.install_weak_deps = False
        base.conf.timeout = 15
        base.read_all_repos()
        for repo in base.repos.iter_enabled():
            if not repo.gpgcheck:
                fail('unsigned_repository_forbidden')
        base.fill_sack(load_system_repo=True)
        installed = list(base.sack.query().installed().filter(name='nginx'))
        if action == 'install' and installed:
            fail('already_installed')
        if action == 'upgrade' and not installed:
            fail('not_installed')
        if action == 'install':
            base.install('nginx')
        else:
            base.upgrade('nginx')
        if policy().get('selinuxUpstreamPorts'):
            base.install('policycoreutils-python-utils')
        base.resolve()
        incoming = list(base.transaction.install_set)
        outgoing = list(base.transaction.remove_set)
        if not incoming:
            fail('already_current')
        if {p.name for p in outgoing} - {p.name for p in incoming}:
            fail('package_removal_forbidden')
        def describe(p):
            return {'name': p.name, 'spec': str(p), 'repo': p.reponame,
                    'checksum': p.chksum[1].hex() if p.chksum else ''}
        transaction = sorted([describe(p) for p in incoming], key=lambda p: p['spec'])
        for entry in transaction:
            if not re.fullmatch(r'[A-Za-z0-9.+:~_-]{1,180}', entry['spec']):
                fail('invalid_package_version')
        recovery = policy().get('recoveryPackages', {})
        for package in outgoing:
            path = recovery.get(str(package))
            if not path or not Path(path).is_relative_to('/var/cache/dnf'):
                fail('recovery_package_missing')
            trusted(path)
            _, metadata = command(['rpm', '-qp', '--qf', '%{NAME}-%{EPOCHNUM}:%{VERSION}-%{RELEASE}.%{ARCH}', path])
            # RPM renders epoch zero explicitly; compare all immutable package fields.
            expected = package.name + '-' + str(package.epoch or 0) + ':' + package.version + '-' + package.release + '.' + package.arch
            if metadata != expected:
                fail('recovery_package_mismatch')
        value = {'manager': 'dnf', 'candidate': next((p['spec'] for p in transaction if p['name'] == 'nginx'), transaction[0]['spec']),
                 'transaction': transaction, 'installed': sorted(str(p) for p in installed),
                 'recovery': sorted(str(p) for p in outgoing)}
        value['digest'] = digest(value)
        return value


def packages(item, action):
    if action == 'upgrade' and (not item.get('test', {}).get('valid') or item.get('enabled') not in ('enabled', 'disabled')):
        fail('existing_service_policy_requires_review')
    _, enabled = command(['systemctl', 'is-enabled', 'nginx'], okay=True)
    if enabled in ('masked', 'masked-runtime'):
        fail('service_masked')
    if action == 'install':
        _, listeners = command(['ss', '-H', '-ltn'], limit=65536)
        if any(len(parts) > 3 and parts[3].rsplit(':', 1)[-1] in ('80', '443') for parts in (line.split() for line in listeners.splitlines())):
            fail('public_port_already_in_use')
    if not item['capabilities'].get('install'):
        fail('packages_not_enabled')
    if shutil.disk_usage('/').free < 536870912:
        fail('insufficient_disk_budget')
    memory = re.search(r'^MemAvailable:\s+([0-9]+)', read('/proc/meminfo', 32768), re.M)
    if not memory or int(memory[1]) < 262144:
        fail('insufficient_memory_budget')
    if sum(Path(f['path']).stat().st_size for f in config_files(item)) > 262144:
        fail('configuration_backup_budget')
    osid = os_info().get('ID')
    if osid == 'almalinux':
        return dnf_packages(item, action)
    if osid not in ('ubuntu', 'debian'):
        fail('package_adapter_not_supported')
    _, output = command(['apt-cache', 'policy', 'nginx'])
    match = re.search(r'^\s*Candidate:\s+(\S+)', output, re.M)
    if not match or match[1] == '(none)':
        fail('package_candidate_unavailable')
    candidate = match[1]
    if not re.fullmatch(r'[A-Za-z0-9.+:~_-]{1,100}', candidate):
        fail('invalid_package_version')
    code, installed = command(['dpkg-query', '-W', '-f=${binary:Package} ${Version}\n', 'nginx*', 'libnginx*'], okay=True)
    installed = '\n'.join(line for line in installed.splitlines() if re.fullmatch(r'[a-z0-9.+:-]+ [a-zA-Z0-9.+:~_-]+', line))
    if action == 'install' and item['state'] != 'not_installed':
        fail('already_installed')
    if action == 'upgrade' and item['state'] == 'not_installed':
        fail('not_installed')
    _, simulation = command(['apt-get', '-s', '--no-remove', 'install', 'nginx=' + candidate], timeout=30)
    if re.search(r'^(Remv|Purg) ', simulation, re.M):
        fail('package_removal_forbidden')
    transaction = [line for line in simulation.splitlines() if re.match(r'^(Inst|Conf) ', line)]
    if not transaction:
        fail('already_current')
    if action == 'upgrade':
        recovery = policy().get('recoveryPackages', {})
        for line in installed.splitlines():
            name, version = line.split(' ', 1)
            path = recovery.get(name + '=' + version)
            if not path or not Path(path).is_relative_to('/var/cache/apt/archives'):
                fail('recovery_package_missing')
            trusted(path)
            _, metadata = command(['dpkg-deb', '-f', path, 'Package', 'Version'])
            if name.split(':')[0] not in metadata or version not in metadata:
                fail('recovery_package_mismatch')
    # The caller approves the full dependency simulation, never only the top-level version.
    return {'manager': 'apt', 'candidate': candidate, 'installed': installed, 'transaction': transaction,
            'repositoryPolicy': clean(output), 'digest': digest([output, installed, transaction])}


def package_info(item):
    result = {'manager': None, 'installed': '', 'candidate': '', 'updateAvailable': None,
              'checkedAt': time.time(), 'source': 'local_repository_cache'}
    osid = os_info().get('ID')
    if item['kind'] != 'system':
        return result
    try:
        if osid in ('ubuntu', 'debian'):
            result['manager'] = 'apt'
            code, installed = command(['dpkg-query', '-W', '-f=${db:Status-Status} ${Version}', 'nginx'], okay=True)
            if code == 0 and installed.startswith('installed '):
                result['installed'] = installed.split(' ', 1)[1]
            code, output = command(['apt-cache', 'policy', 'nginx'], okay=True)
            candidate = re.search(r'^\s*Candidate:\s+(\S+)', output, re.M)
            if code == 0 and candidate and re.fullmatch(r'[A-Za-z0-9.+:~_-]{1,100}', candidate[1]):
                result['candidate'] = candidate[1]
                if result['installed']:
                    newer, _ = command(['dpkg', '--compare-versions', candidate[1], 'gt', result['installed']], okay=True)
                    result['updateAvailable'] = newer == 0
        elif osid == 'almalinux':
            result['manager'] = 'dnf'
            code, installed = command(['rpm', '-q', '--qf', '%{EPOCHNUM}:%{VERSION}-%{RELEASE}.%{ARCH}', 'nginx'], okay=True)
            if code == 0:
                result['installed'] = clean(installed)
            code, output = command(['dnf', '-q', '--cacheonly', 'repoquery', '--upgrades', '--latest-limit=1', '--qf', '%{epoch}:%{version}-%{release}.%{arch}', 'nginx'], timeout=10, okay=True)
            if code == 0:
                candidates = [x for x in output.splitlines() if re.fullmatch(r'[0-9]+:[A-Za-z0-9.+~_-]+\.[A-Za-z0-9_]+', x)]
                result['candidate'] = candidates[-1] if candidates else result['installed']
                result['updateAvailable'] = bool(candidates) if result['installed'] else None
    except (ValueError, OSError):
        result['unavailable'] = True
    return result


def fingerprint(item):
    return digest([identity(), item.get('revision'), item.get('state'), item.get('enabled'), item.get('mainPid'), config_files(item), policy(), hashlib.sha256(Path(__file__).read_bytes()).hexdigest()])


def release_sha():
    path = INSTALLED.parent / 'nginx-manager-release'
    if not path.is_file():
        fail('host_release_unknown')
    value = read(trusted(path), 100).strip()
    if not re.fullmatch(r'[a-f0-9]{40}', value):
        fail('host_release_unknown')
    return value


def preview(body):
    if not re.fullmatch(r'[a-f0-9]{24}', str(body.get('actor', ''))) or not re.fullmatch(r'[a-f0-9]{40}', str(body.get('release', ''))):
        fail('invalid_actor_release')
    if body.get('release') != release_sha():
        fail('host_release_changed')
    item = instance(body.get('instance'))
    action = body.get('action')
    if action not in SERVICE_ACTIONS | HTTPS_ACTIONS | {'config', 'restore', 'install', 'upgrade'}:
        fail('invalid_action')
    if action in SERVICE_ACTIONS and not item['capabilities'].get('service'):
        fail('service_not_enabled')
    params = body.get('params') or {}
    detail = {}
    if action in ('config', 'restore'):
        if not item['capabilities'].get('write'):
            fail('config_not_enabled')
        if action == 'restore':
            old = receipt(params.get('backup'))
            if old.get('instance') != item['id'] or old.get('status') not in ('success', 'rolled_back', 'unknown') or not old.get('backup'):
                fail('backup_not_found')
            if old.get('status') == 'unknown':
                _, active = command(['systemctl', 'is-active', 'ismd5-nginx-' + old['id'] + '.service'], okay=True)
                if active in ('active', 'activating'):
                    fail('operation_active')
            detail = old['backup']
            params = {'backup': params['backup']}
        elif 'file' in params:
            if item.get('state') == 'active' and not policy().get('probes'):
                fail('configuration_probe_required')
            detail = existing_config(item, params)
            if blocklist_probe(detail['candidate']):
                blocklist_postflight(detail['previous'])
        else:
            path, candidate = validate_site(params)
            trusted(path.parent)
            old = read(path) if path.exists() else None
            if 'tlsProfile' in params:
                if item.get('state') != 'active' or old is not None:
                    fail('managed_tls_origin_unavailable')
                _, dump = command([item['binary'], '-T', '-c', item['config']], limit=262144)
                names = [name for group in re.findall(r'(?m)^\s*server_name\s+([^;]+);', dump) for name in group.split()]
                if params['domain'] in names:
                    fail('managed_site_already_exists')
            if old is not None and not old.startswith(MARKER):
                fail('configuration_not_owned')
            detail = {'path': str(path), 'previous': old, 'candidate': candidate,
                      'newSite': old is None}
    if action in HTTPS_ACTIONS:
        detail = https_plan(item, action, params)
    if action in ('install', 'upgrade'):
        detail = packages(item, action)
    if action in ('stop', 'restart', 'install', 'upgrade') and body.get('maintenanceConfirmed') is not True:
        fail('maintenance_confirmation_required')
    if action in ('start', 'restart', 'reload') and not item.get('test', {}).get('valid'):
        fail('current_configuration_invalid')
    key = os.urandom(16).hex()
    plan = {'id': key, 'status': 'preview', 'actor': body['actor'], 'release': body['release'],
            'host': identity(), 'helper': VERSION, 'instance': item['id'], 'action': action,
            'params': params, 'detail': detail, 'selinuxUpstreamPorts': policy().get('selinuxUpstreamPorts', []), 'fingerprint': fingerprint(item), 'helperSha': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            'createdAt': time.time(), 'expiresAt': time.time() + 300, 'progress': 0}
    save(state() / (key + '.json'), plan)
    return public_receipt(plan)


def receipt(key):
    if not isinstance(key, str) or not re.fullmatch(r'[a-f0-9]{32}', key):
        fail('invalid_operation')
    return json.loads(read(state() / (key + '.json'), 524288))


def public_receipt(plan):
    out = {k: v for k, v in plan.items() if k not in ('fingerprint', 'detail', 'backup', 'params', 'packageBackup', 'capacity')}
    if 'error' in out:
        out['operationError'] = out.pop('error')
    detail = plan.get('detail', {})
    out['preview'] = {k: clean(v) if isinstance(v, str) else v for k, v in detail.items() if k not in ('previous',)}
    if 'previous' in detail:
        out['preview']['before'] = clean(detail['previous'] or '')
    out['backupAvailable'] = bool(plan.get('backup'))
    return out


def execute(body):
    trusted(INSTALLED)
    if Path(__file__).resolve() != INSTALLED:
        fail('helper_not_installed')
    key = body.get('id')
    plan = receipt(key)
    if plan['actor'] != body.get('actor') or plan['release'] != body.get('release') or plan['host'] != identity():
        fail('operation_binding_changed')
    with open(state() / 'admission.lock', 'a') as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        plan = receipt(key)
        if plan['status'] != 'preview':
            return public_receipt(plan)
        if plan['release'] != release_sha() or plan['expiresAt'] < time.time() or plan['fingerprint'] != fingerprint(instance(plan['instance'])):
            fail('preview_stale')
        if any(json.loads(read(p, 524288)).get('status') in ('queued', 'running') for p in state().glob('*.json')):
            fail('operation_active')
        cap = body.get('capacity')
        if cap is not None:
            if not isinstance(cap, dict) or cap.get('id') != key or not re.fullmatch(r'[a-f0-9]{32}', str(cap.get('owner', ''))):
                fail('invalid_capacity_lease')
            plan['capacity'] = {'id': key, 'owner': cap['owner']}
        plan.update(status='queued', progress=1)
        save(state() / (key + '.json'), plan)
        try:
            command(['systemd-run', '--quiet', '--collect', '--unit=ismd5-nginx-' + key,
                     '--property=RuntimeMaxSec=1200', '--property=UMask=0077',
                     '/usr/bin/python3', str(INSTALLED), '--worker', key])
        except Exception:
            plan.update(status='unknown', error='worker_admission_unknown')
            save(state() / (key + '.json'), plan)
            raise
    return public_receipt(plan)


def write_config(path, text):
    trusted(path.parent)
    if path.exists():
        trusted(path)
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix='.ismd5-nginx-')
    try:
        with os.fdopen(fd, 'w') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        metadata = path.stat() if path.exists() else None
        os.chmod(temp, stat.S_IMODE(metadata.st_mode) if metadata else 0o644)
        if metadata:
            os.chown(temp, metadata.st_uid, metadata.st_gid)
        os.replace(temp, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def prepare_selinux():
    if os_info().get('ID') != 'almalinux':
        return
    _, mode = command(['getenforce'])
    if mode != 'Enforcing':
        fail('selinux_enforcing_required')
    ports = policy().get('selinuxUpstreamPorts', [])
    if not ports or len(ports) > 8 or any(type(p) is not int or not 1024 <= p <= 65535 for p in ports):
        fail('selinux_scope_not_prepared')
    if not shutil.which('semanage') or not shutil.which('semodule'):
        fail('selinux_tools_required')
    module = state() / 'nginx-manager-upstream.cil'
    content = '(type nginx_manager_upstream_port_t)\n(roletype object_r nginx_manager_upstream_port_t)\n(typeattributeset port_type (nginx_manager_upstream_port_t))\n(allow httpd_t nginx_manager_upstream_port_t (tcp_socket (name_connect)))\n'
    _, modules = command(['semodule', '-l'], timeout=30)
    exists = bool(re.search(r'^nginx-manager-upstream\s', modules, re.M))
    if exists and (not module.is_file() or read(module, 8192) != content):
        fail('selinux_module_not_owned')
    if not exists:
        fd = os.open(module, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'w') as output:
            output.write(content)
        command(['semodule', '-i', str(module)], timeout=90)
    _, local = command(['semanage', 'port', '-l', '-C'], timeout=30)
    for port in sorted(set(ports)):
        found = None
        for line in local.splitlines():
            fields = line.split(None, 2)
            if len(fields) != 3 or fields[1] != 'tcp':
                continue
            for part in fields[2].replace(' ', '').split(','):
                if re.fullmatch(r'[0-9]+(?:-[0-9]+)?', part):
                    bounds = [int(n) for n in part.split('-')]
                    if bounds[0] <= port <= bounds[-1]:
                        found = fields[0]
        if found and found != 'nginx_manager_upstream_port_t':
            fail('selinux_port_already_owned')
        if not found:
            command(['semanage', 'port', '-a', '-t', 'nginx_manager_upstream_port_t', '-p', 'tcp', str(port)], timeout=30)


def package_mask(plan, path):
    mask = Path('/run/systemd/system/nginx.service')
    if mask.exists() or mask.is_symlink():
        fail('runtime_unit_override_requires_review')
    plan['runtimeMaskOwned'] = True
    save(path, plan)
    command(['systemctl', 'mask', '--runtime', 'nginx.service'])


def package_unmask(plan):
    if not plan.get('runtimeMaskOwned'):
        return
    mask = Path('/run/systemd/system/nginx.service')
    if mask.is_symlink() and os.readlink(mask) == '/dev/null':
        command(['systemctl', 'unmask', '--runtime', 'nginx.service'])
    elif mask.exists() or mask.is_symlink():
        fail('runtime_unit_override_changed')
    plan['runtimeMaskOwned'] = False


def release_capacity(plan):
    capacity = plan.get('capacity')
    if not capacity:
        return
    if capacity.get('id') != plan.get('id') or not re.fullmatch(r'[a-f0-9]{32}', str(capacity.get('owner', ''))):
        fail('invalid_capacity_lease')
    agent = INSTALLED.parent / 'admin-operations-agent.php'
    trusted(agent)
    php = 'require "/www/server/app-update/admin-operations-agent.php"; echo json_encode(aoCapacityRelease(json_decode(base64_decode($argv[1]), true)));'
    command(['/usr/bin/php', '-r', php, base64.b64encode(json.dumps(capacity).encode()).decode()], timeout=10)


def route_check(candidate):
    listen = re.search(r'^    listen ([0-9]+)( ssl)?;$', candidate, re.M)
    domain = re.search(r'^    server_name ([a-z0-9.-]+);$', candidate, re.M)
    revision = re.search(r'^    add_header X-Nginx-Manager-Revision "([a-f0-9]{64})" always;$', candidate, re.M)
    if not listen or not domain or not revision:
        fail('managed_template_changed')
    end, stable = time.monotonic() + 15, 0
    while time.monotonic() < end:
        base = ['curl', '--noproxy', '*', '--fail', '--silent', '--max-time', '3', '--dump-header', '-', '--output', '/dev/null']
        args = (['--resolve', domain[1] + ':' + listen[1] + ':127.0.0.1',
                 'https://' + domain[1] + ':' + listen[1] + '/'] if listen[2] else
                ['--header', 'Host: ' + domain[1], 'http://127.0.0.1:' + listen[1] + '/'])
        code, headers = command(base + args, timeout=4, okay=True)
        recognized = re.search(r'^X-Nginx-Manager-Revision: ' + revision[1] + r'\s*$', headers, re.I | re.M)
        stable = stable + 1 if code == 0 and recognized else 0
        if stable >= 3:
            return
        time.sleep(1)
    fail('managed_route_postflight_failed')


def worker(key):
    plan = receipt(key)
    if plan['status'] != 'queued':
        fail('worker_already_claimed')
    path = state() / (key + '.json')
    changed = False
    backup = None
    stack = contextlib.ExitStack()
    try:
        # Same deploy lock as the current updater and Incident Nginx repair.
        with contextlib.nullcontext(stack):
            for name in ('/tmp/quangit-deploy.lock', str(state() / 'mutation.lock')):
                f = stack.enter_context(open(name, 'a'))
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            plan = receipt(key)
            if plan['status'] != 'queued' or plan['expiresAt'] < time.time() or plan['host'] != identity() or plan['release'] != release_sha():
                fail('preview_stale')
            item = instance(plan['instance'])
            if plan['fingerprint'] != fingerprint(item):
                fail('preview_stale')
            plan.update(status='running', progress=10, startedAt=time.time())
            save(path, plan)
            action = plan['action']
            if action in SERVICE_ACTIONS:
                changed = True
                command(['systemctl', action, 'nginx'], timeout=45)
                _, actual = command(['systemctl', 'is-enabled' if action in ('enable', 'disable') else 'is-active', 'nginx'], okay=True)
                expected = 'disabled' if action == 'disable' else 'enabled' if action == 'enable' else 'inactive' if action == 'stop' else 'active'
                if actual != expected:
                    fail('service_postflight_failed')
            elif action in ('config', 'restore'):
                data = plan['detail']
                changed = True
                if not data.get('existingConfig'):
                    prepare_selinux()
                plan['selinuxPrepared'] = not data.get('existingConfig') and os_info().get('ID') == 'almalinux'
                save(path, plan)
                target = config_target(data, item)
                previous = read(target) if target.exists() else None
                candidate = data.get('candidate') if action == 'config' else data.get('previous')
                existing = data.get('existingConfig') is True
                if not existing and ((previous is not None and not previous.startswith(MARKER)) or
                                     (candidate is not None and not candidate.startswith(MARKER))):
                    fail('configuration_not_owned')
                before = worker_ids(item) if existing and item.get('state') == 'active' else set()
                backup = {'path': str(target), 'previous': previous, 'existingConfig': existing}
                plan['backup'] = backup
                save(path, plan)
                changed = True
                if candidate is None:
                    trusted(target)
                    target.unlink()
                else:
                    write_config(target, candidate)
                if not test_config(item)['valid']:
                    fail('configuration_test_failed')
                if item.get('state') == 'active':
                    command(['systemctl', 'reload', 'nginx'])
                    if not test_config(item)['valid']:
                        fail('configuration_postflight_failed')
                    config_postflight(item, candidate, existing, before)
                    if existing:
                        retain_blocklist(target, candidate)

            elif action in HTTPS_ACTIONS:
                detail = https_plan(item, action, plan['params'])
                if action == 'https-issue':
                    https_issue(item, detail)
                else:
                    record = https_paths(detail['domain'])[0]
                    https_timer()
                    https_renew_site(item, json.loads(read(trusted(record), 8192)))
            elif action in ('install', 'upgrade'):
                current = packages(item, action)
                if current['digest'] != plan['detail']['digest']:
                    fail('package_plan_changed')
                # dpkg/apt retain their own lock. Never kill/retry a competing package transaction.
                plan.update(progress=30)
                save(path, plan)
                changed = True
                package_mask(plan, path)
                plan['packageBackup'] = [{'path': f['path'], 'mode': stat.S_IMODE(Path(f['path']).stat().st_mode),
                    'content': base64.b64encode(read(f['path']).encode()).decode()} for f in config_files(item)]
                save(path, plan)
                if current.get('manager') == 'dnf':
                    command(['dnf', '--assumeyes', '--setopt=gpgcheck=1', '--setopt=install_weak_deps=False',
                             'install'] + [p['spec'] for p in current['transaction']], timeout=900, limit=524288)
                else:
                    command(['apt-get', '--yes', '--no-remove', '-o', 'APT::Get::AllowUnauthenticated=false',
                             '-o', 'Acquire::AllowInsecureRepositories=false', '-o', 'Dpkg::Options::=--force-confold',
                             'install', 'nginx=' + current['candidate']], timeout=900, limit=524288)
                package_unmask(plan)
                if not test_config(instance('system'))['valid']:
                    fail('package_postflight_failed')
                if action == 'install':
                    command(['systemctl', 'disable', 'nginx'], timeout=30)
                    command(['systemctl', 'stop', 'nginx'], timeout=30)
                    plan['installationState'] = 'installed_disabled_waiting_for_operator'
                else:
                    command(['systemctl', 'enable' if item['enabled'] == 'enabled' else 'disable', 'nginx'], timeout=30)
                    command(['systemctl', 'restart' if item['state'] == 'active' else 'stop', 'nginx'], timeout=45)
                    _, active = command(['systemctl', 'is-active', 'nginx'], okay=True)
                    if active != ('active' if item['state'] == 'active' else 'inactive'):
                        fail('package_service_postflight_failed')
            plan.update(status='success', progress=100, finishedAt=time.time())
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else 'host_operation_failed'
        status = 'unknown' if changed else 'failed'
        if backup:
            try:
                target = config_target(backup, item)
                rollback_before = worker_ids(item) if item.get('state') == 'active' else set()
                if backup['previous'] is None:
                    trusted(target)
                    target.unlink(missing_ok=True)
                else:
                    write_config(target, backup['previous'])
                if not test_config(instance(plan['instance']))['valid']:
                    fail('rollback_test_failed')
                if item.get('state') == 'active':
                    command(['systemctl', 'reload', 'nginx'])
                    config_postflight(item, backup['previous'], backup.get('existingConfig') is True, rollback_before)
                    if backup.get('existingConfig') is True:
                        retain_blocklist(target, backup['previous'])
                status = 'rolled_back'
            except Exception:
                code = 'rollback_requires_attention'
        plan.update(status=status, error=code, progress=100, finishedAt=time.time())
    finally:
        try:
            package_unmask(plan)
        except Exception:
            plan['runtimeMaskReleasePending'] = True
        try:
            release_capacity(plan)
            if plan.get('capacity'):
                plan['capacityReleased'] = True
        except Exception:
            plan['capacityReleasePending'] = True
        save(path, plan)
        stack.close()


def dispatch(action, body):
    if action == 'nginx-blocklist-counts':
        return read_blocklist_counter(body)
    if action == 'nginx-blocklist-bootstrap':
        return bootstrap_blocklist(body)
    if action == 'nginx-snapshot':
        return {'version': VERSION, 'identity': identity(), 'os': os_info().get('PRETTY_NAME'),
                'instances': instances(), 'checkedAt': time.time()}
    if action == 'nginx-preview':
        return preview(body)
    if action == 'nginx-execute':
        return execute(body)
    if action == 'nginx-receipt':
        plan = receipt(body.get('id'))
        if plan['actor'] != body.get('actor'):
            fail('operation_actor_mismatch')
        if plan['status'] in ('queued', 'running') and time.time() - plan.get('startedAt', plan['createdAt']) > 20:
            code, active = command(['systemctl', 'is-active', 'ismd5-nginx-' + plan['id'] + '.service'], okay=True)
            if active not in ('active', 'activating'):
                plan.update(status='unknown', error='worker_interrupted', finishedAt=time.time())
                save(state() / (plan['id'] + '.json'), plan)
        if plan.get('capacityReleasePending') or plan['status'] == 'unknown':
            _, active = command(['systemctl', 'is-active', 'ismd5-nginx-' + plan['id'] + '.service'], okay=True)
            if active not in ('active', 'activating'):
                try:
                    release_capacity(plan)
                    if plan.get('capacity'):
                        plan['capacityReleased'] = True
                        plan.pop('capacityReleasePending', None)
                        save(state() / (plan['id'] + '.json'), plan)
                except Exception:
                    pass
        if plan['actor'] != body.get('actor'):
            fail('operation_actor_mismatch')
        return public_receipt(plan)
    item = instance(body.get('instance'))
    if action == 'nginx-https':
        return https_status(item)
    if action == 'nginx-config':
        if body.get('packages') is True:
            return package_info(item)
        if body.get('validate') is True:
            return validate_draft(item, body)
        cfg = policy()
        profiles = cfg.get('tlsProfiles', {})
        return {'items': config_files(item), 'upstreams': list(cfg.get('upstreams', {})), 'ports': cfg.get('listenPorts', [80]),
                'tlsProfiles': list(profiles) if isinstance(profiles, dict) else []}
    if action == 'nginx-sources':
        return {'items': [{k: v for k, v in s.items() if not k.startswith('_')} for s in sources(item)]}
    if action == 'nginx-logs':
        return logs(item, body)
    fail('action_not_allowed')




def validate_namespace(manifest_path):
    if os.geteuid() != 0:
        fail('validation_requires_root')
    manifest = Path(manifest_path)
    if manifest.name != 'request.json' or not manifest.parent.name.startswith('.validate-') or manifest.parent.parent != STATE:
        fail('invalid_validation_request')
    trusted(manifest)
    request = json.loads(read(manifest, 8192))
    if os.readlink('/proc/self/ns/mnt') == request.get('namespace'):
        fail('validation_namespace_required')
    # unshare must make all mounts private before any bind is attempted.
    for line in Path('/proc/self/mountinfo').read_text().splitlines():
        if any(part.startswith(('shared:', 'master:', 'propagate_from:')) for part in line.split(' - ', 1)[0].split()[6:]):
            fail('validation_mount_not_private')
    item = instance(request.get('instance'))
    target = config_target({'path': request['target'], 'existingConfig': True}, item)
    candidate = trusted(manifest.parent / 'candidate.conf')
    command(['mount', '--bind', str(candidate), str(target)], timeout=4)
    # Only this private namespace sees the candidate. Existing includes/certificates
    # resolve exactly as production, without replacing any live configuration bytes.
    code, output = command([item['binary'], '-t', '-c', item['config']], timeout=8, okay=True)
    return {'validationVersion': 1, 'valid': code == 0, 'output': clean(output)[-8192:]}


def validate_draft(item, body):
    if body.get('release') != release_sha():
        fail('host_release_changed')
    if not item['capabilities'].get('write'):
        fail('config_not_enabled')
    with contextlib.ExitStack() as stack:
        for name, mode in [('/tmp/quangit-deploy.lock', fcntl.LOCK_SH), (str(state() / 'validation.lock'), fcntl.LOCK_EX)]:
            lock = stack.enter_context(open(name, 'a'))
            try:
                fcntl.flock(lock, mode | fcntl.LOCK_NB)
            except BlockingIOError:
                fail('operation_active')
        data = existing_config(item, body.get('params'))
        with tempfile.TemporaryDirectory(prefix='.validate-', dir=state()) as directory:
            directory = Path(directory)
            candidate = directory / 'candidate.conf'
            candidate.write_text(data['candidate'])
            candidate.chmod(0o600)
            manifest = directory / 'request.json'
            save(manifest, {'instance': item['id'], 'target': data['path'], 'namespace': os.readlink('/proc/self/ns/mnt')})
            code, output = command(['unshare', '--mount', '--propagation', 'private', '--', '/usr/bin/python3',
                str(INSTALLED), '--validate-namespace', str(manifest)], timeout=25, limit=16384, okay=True)
            try:
                result = json.loads(output)
            except ValueError:
                result = {}
            if code or result.get('validationVersion') != 1 or type(result.get('valid')) is not bool:
                return {'validationVersion': 1, 'valid': None, 'output': 'validation_unavailable'}
            return result


def provision_roots(dump, existing):
    if not isinstance(existing, list) or len(existing) > 4:
        fail('invalid_config_roots')
    roots = list(existing)
    for name in re.findall(r'^# configuration file (.+):$', dump, re.M)[:64]:
        path = Path(name).resolve()
        root = path.parent
        if path.is_relative_to('/etc/nginx') or str(root) in roots or len(root.parts) < 4:
            continue
        if len(roots) >= 4:
            break
        try:
            trusted(path)
            trusted(root)
            if path.is_file():
                roots.append(str(root))
        except (ValueError, OSError):
            continue
    return roots


def provision_probes(dump):
    # Resolve directly to local TLS ingress; never use public DNS/CDN for acceptance.
    domains = []
    for value in re.findall(r'(?m)^\s*server_name\s+([^;]+);', dump):
        for domain in value.split():
            if re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?', domain) and '.' in domain and domain not in domains:
                domains.append(domain)
    for domain in domains[:2]:
        probes = []
        for path in ['/api/system/health', '/api/system/ready', '/css/style.bundle.css']:
            probe = {'url': 'https://' + domain + path, 'resolve': domain + ':443:127.0.0.1'}
            try:
                code, status = command(['curl', '--fail', '--silent', '--max-time', '3', '--output', '/dev/null',
                    '--write-out', '%{http_code}', '--resolve', probe['resolve'], probe['url']], timeout=4, okay=True)
            except ValueError:
                break
            if code or status != '200':
                break
            probes.append(probe)
        if len(probes) == 3:
            return probes
    return ['http://127.0.0.1:80/']


def provision_recovery(existing, osid):
    if not isinstance(existing, dict):
        fail('invalid_recovery_policy')
    result = dict(existing)
    if osid not in ('ubuntu', 'debian'):
        return result
    query = '-f=' + chr(36) + '{binary:Package} ' + chr(36) + '{Version}\n'
    _, installed = command(['dpkg-query', '-W', query, 'nginx*', 'libnginx*'], okay=True)
    cache = Path('/var/cache/apt/archives')
    for line in installed.splitlines()[:32]:
        if not re.fullmatch(r'[a-z0-9.+:-]+ [a-zA-Z0-9.+:~_-]+', line):
            continue
        name, version = line.split(' ', 1)
        base = name.split(':')[0]
        for encoded in dict.fromkeys([version, version.replace(':', '%3a')]):
            for path in sorted(cache.glob(base + '_' + encoded + '_*.deb'))[:2]:
                try:
                    trusted(path)
                    _, metadata = command(['dpkg-deb', '-f', str(path), 'Package', 'Version'], timeout=4)
                    package = re.search(r'^Package:\s*(\S+)$', metadata, re.M)
                    release = re.search(r'^Version:\s*(\S+)$', metadata, re.M)
                    if package and release and package[1] == base and release[1] == version:
                        result[name + '=' + version] = str(path)
                except (ValueError, OSError):
                    continue
    return result


def provision():
    # Root-only deployment entry point, deliberately absent from the SSH/API protocol.
    if os.geteuid() != 0:
        fail('provision_requires_root')
    trusted(INSTALLED)
    if Path(__file__).resolve() != INSTALLED:
        fail('helper_not_installed')
    release_sha()
    trusted(POLICY.parent)
    trusted(POLICY, missing=True)
    before = json.loads(read(POLICY, 32768)) if POLICY.exists() else {}
    if not isinstance(before, dict):
        fail('invalid_provision_policy')
    if before.get('autoProvision') is False:
        return {'version': VERSION, 'status': 'disabled', 'changed': False}
    info = os_info()
    accepted = (info.get('ID'), info.get('VERSION_ID')) in {('ubuntu', '24.04'), ('debian', '12'), ('almalinux', '9.8')}
    binary = Path('/usr/sbin/nginx')
    if not accepted or (binary.exists() and not system_service()) or (not binary.exists() and Path('/www/server/nginx/sbin/nginx').exists()):
        return {'version': VERSION, 'status': 'unsupported', 'changed': False}
    dump = ''
    if binary.exists() and Path('/etc/nginx/nginx.conf').is_file():
        _, dump = command([str(binary), '-T', '-c', '/etc/nginx/nginx.conf'], limit=1048576, okay=True)
    cfg = dict(before)
    for key in ('service', 'config', 'existingConfig', 'packages', 'autoProvision'):
        cfg.setdefault(key, True)
    cfg['configRoots'] = provision_roots(dump, cfg.get('configRoots', []))
    if 'probes' not in cfg:
        cfg['probes'] = provision_probes(dump)
    upstream = re.search(r'\bproxy_pass\s+(https?://127\.0\.0\.1:[0-9]{1,5})[;/]', dump)
    cfg.setdefault('upstreams', {'app': upstream[1] if upstream else 'http://127.0.0.1:3000'})
    cfg.setdefault('listenPorts', [80])
    cfg.setdefault('managedHttps', True)
    cfg['recoveryPackages'] = provision_recovery(cfg.get('recoveryPackages', {}), info.get('ID'))
    if len(json.dumps(cfg).encode()) > 32768:
        fail('provision_policy_budget')
    changed = cfg != before
    if cloudflare_real_ip_policy(cfg):
        cloudflare_real_ip_timer()
    if changed:
        save(POLICY, cfg)
    return {'version': VERSION, 'status': 'provisioned', 'changed': changed,
            'service': cfg['service'], 'config': cfg['config'], 'packages': cfg['packages'],
            'existingConfig': cfg['existingConfig'], 'adoptedRoots': len(cfg['configRoots']),
            'probes': len(cfg['probes']), 'recoveryPackages': len(cfg['recoveryPackages'])}


def main():
    try:
        if len(sys.argv) == 3 and sys.argv[1] == '--validate-namespace':
            try:
                print(json.dumps(validate_namespace(sys.argv[2]), separators=(',', ':')))
                return 0
            except Exception as error:
                print(json.dumps({'error': str(error) if isinstance(error, ValueError) else 'validation_unavailable'}))
                return 1
        if len(sys.argv) == 4 and sys.argv[1] == '--notifyvn':
            try:
                result = setup_notifyvn(sys.argv[2], sys.argv[3])
            except Exception:
                print('NotifyVN Nginx: setup_failed', file=sys.stderr)
                return 1
            if result in ('direct', 'current', 'configured'):
                print('NotifyVN Nginx:', result)
            else:
                print('Cảnh báo: Chưa xác minh được cấu hình Nginx cho NotifyVN (' + result +
                      '). Xem docs/NGINX_MANAGER.md#notifyvn-sse.', file=sys.stderr)
            return 0
        if len(sys.argv) == 2 and sys.argv[1] == '--provision':
            try:
                print(json.dumps(provision(), separators=(',', ':')))
                return 0
            except Exception as error:
                print(json.dumps({'error': str(error) if isinstance(error, ValueError) else 'nginx_provision_failed'}))
                return 1
        if len(sys.argv) == 2 and sys.argv[1] == '--renew-https':
            try:
                return int(https_renew_all() != 0)
            except Exception:
                print('https_renewal_unavailable', file=sys.stderr)
                return 1
        if len(sys.argv) == 2 and sys.argv[1] == '--cloudflare-real-ip':
            try:
                print(json.dumps({'status': refresh_cloudflare_real_ip()}))
                return 0
            except BlockingIOError:
                print(json.dumps({'status': 'busy'}))
                return 0
            except Exception as error:
                print(json.dumps({'error': str(error) if isinstance(error, ValueError) else 'cloudflare_real_ip_failed'}))
                return 1
        if len(sys.argv) == 2 and sys.argv[1] == '--blocklist-counter':
            collect_blocklist()
            return
        if len(sys.argv) == 3 and sys.argv[1] == '--worker':
            worker(sys.argv[2])
            return
        if len(sys.argv) != 3 or len(sys.argv[2]) > MAX * 2:
            fail('invalid_input')
        body = json.loads(base64.b64decode(sys.argv[2], validate=True))
        if not isinstance(body, dict):
            fail('invalid_input')
        print(json.dumps(dispatch(sys.argv[1], body), separators=(',', ':')))
    except Exception as error:
        # No command output, credentials, config or process arguments in an error.
        print(json.dumps({'error': str(error) if isinstance(error, ValueError) else 'nginx_host_unavailable'}))
        return


if __name__ == '__main__':
    sys.exit(main() or 0)
