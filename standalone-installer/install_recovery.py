"""Resume only a private, authenticated installer-owned project; never delete data."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile

import apply_engine
import deploy_engine
from distribution import runtime_images
from install_session import SessionError


def private_json(path: Path) -> dict:
    info = path.lstat()
    if (path.is_symlink() or not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
            or info.st_mode & 0o077 or info.st_size > 1024 * 1024):
        raise SessionError("Recovery metadata must be an owned private regular file")
    value = json.loads(path.read_text())
    if not isinstance(value, dict):
        raise SessionError("Invalid recovery metadata")
    return value


def identity(root: Path, domain: str) -> tuple[dict, dict, dict]:
    if root.is_symlink() or root.resolve() != root or not root.is_dir():
        raise SessionError("Recovery path is unsafe")
    info = root.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise SessionError("Recovery directory must be owner-private")
    owner, state, plan = (private_json(root / n) for n in ('owner.json', 'state.json', 'plan.json'))
    if (owner.get('owner') != 'quangit-standalone-installer'
            or owner.get('project') != deploy_engine.PROJECT
            or not re.fullmatch('[a-f0-9]{32}', str(owner.get('installId', '')))
            or not re.fullmatch('[a-f0-9]{40}', str(owner.get('commit', '')))
            or any(state.get(k) != owner[k] for k in ('owner', 'project', 'installId', 'commit'))
            or state.get('domain') != domain or plan.get('domain') != domain
            or plan.get('project') != owner['project']
            or plan.get('release', {}).get('commit') != owner['commit']
            or state.get('appBinding') != plan.get('appBinding')):
        raise SessionError("Existing installation ownership, domain or release does not match")
    if state.get('state') not in {'prepared', 'installing', 'failed', 'ready-local'}:
        raise SessionError("Unsupported recovery checkpoint")
    if not re.fullmatch(r'127\.0\.0\.1:390[89][0-9]', str(plan.get('appBinding', ''))):
        raise SessionError("Recovery application port is not an approved loopback binding")
    found = set()
    for p in root.rglob('*'):
        if p.is_symlink() or not (p.is_dir() or p.is_file()):
            raise SessionError("Unsafe file in the installation tree")
        if p.is_file():
            found.add(p.relative_to(root).as_posix())
    if found != apply_engine.EXPECTED_FILES | {'owner.json', 'state.json'}:
        raise SessionError("Unknown files in installation; recovery requires review")
    return owner, state, plan


def validate(root: Path, domain: str, statement: dict, manifest: dict) -> tuple[dict, dict]:
    owner, state, plan = identity(root, domain)
    if statement['commit'] != owner['commit'] or manifest['commit'] != owner['commit'] or manifest['registryImages'] != statement['registryImages']:
        raise SessionError("Recovery requires the original authenticated release")
    images = runtime_images(manifest['registryImages'], manifest.get('registryMirrors', {}))
    if plan['release']['imageDigests'] != images:
        raise SessionError("Recovery image digests differ from the authenticated release")
    # Reuse the complete config/secrets validator without accepting extra state
    # files as prepared input or regenerating any secret.
    with tempfile.TemporaryDirectory(prefix='standalone-recovery-check-') as directory:
        prepared = Path(directory)
        for name in apply_engine.EXPECTED_FILES:
            source = root / name
            if source.is_symlink() or source.resolve() != source or not source.is_file():
                raise SessionError("Unsafe existing recovery configuration")
            info = source.stat()
            if info.st_uid != os.geteuid() or info.st_mode & 0o077 or info.st_size > 1024 * 1024:
                raise SessionError("Recovery configuration permissions changed")
            target = prepared / name
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            target.chmod(0o600)
        apply_engine.check_prepared(prepared, plan)
    expected = deploy_engine.build_compose(plan)
    for category, names in (('volume', expected['volumes']), ('network', expected['networks'])):
        listing = apply_engine.docker([category, 'ls', '--format', '{{.Name}}']).splitlines()
        for name in listing:
            if not name.startswith(deploy_engine.PROJECT + '_'):
                continue
            key = name[len(deploy_engine.PROJECT) + 1:]
            if key not in names:
                raise SessionError("Unrecognized project resource; recovery refused")
            item = json.loads(apply_engine.docker([category, 'inspect', name]))[0]
            labels = item.get('Labels') or {}
            if labels.get('com.docker.compose.project') != deploy_engine.PROJECT:
                raise SessionError("Foreign project resource; recovery refused")
    ids = apply_engine.docker(['ps', '-aq', '--filter', 'name=^/' + deploy_engine.PROJECT + '-']).splitlines()
    for cid in ids:
        item = json.loads(apply_engine.docker(['inspect', cid]))[0]
        labels = item['Config'].get('Labels') or {}
        service = labels.get('com.docker.compose.service')
        if (labels.get('com.docker.compose.project') != deploy_engine.PROJECT
                or service not in expected['services']
                or item['Config']['Image'] != expected['services'][service]['image']
                or labels.get('com.docker.compose.project.working_dir') != str(root)):
            raise SessionError("Existing container is not owned by this installation")
    return owner, plan


def resume(statement: dict, manifest: dict, domain: str, *, confirm=input) -> dict:
    import https_ingress
    root, lock, marker, fixture = apply_engine.lab_paths()
    if os.geteuid() != 0 or fixture:
        raise SessionError("Recovery requires the real root-owned installation")
    apply_engine.check_lab_marker(marker, False)
    fd = apply_engine.lock_exclusive(lock)
    try:
        owner, plan = validate(root, domain, statement, manifest)
        if confirm("Bạn xác nhận tiếp tục cài đặt? [y/n]: ").strip().lower() != 'y':
            raise SessionError("Recovery cancelled; existing data retained")
        # Keep all ordinary OS/Fleet/site visibility gates. Only the verified
        # installation's own existing-resource blocker is expected here.
        script = Path(deploy_engine.__file__).with_name('install.sh')
        report = subprocess.run(['bash', str(script), '--dry-run', '--mode', 'docker',
                                 '--non-interactive', '--domain', domain, '--json'],
                                capture_output=True, text=True, timeout=45)
        data = json.loads(report.stdout)
        allowed = {'Existing Application installation or managed resources detected: migration is separate'}
        if (report.returncode not in (0, 3) or set(data.get('blockers', [])) - allowed
                or data.get('fleetResourcesDetected') is not False
                or data.get('domain') != domain or data.get('mode') != 'docker'
                or data.get('changesApplied') is not False):
            raise SessionError("Recovery host checks blocked; existing data retained")
        port = int(plan['appBinding'].rsplit(':', 1)[1])
        if not apply_engine.ready(port, owner['commit']):
            apply_engine.compose(root, ['up', '-d', '--wait', '--wait-timeout', '240'], timeout=330)
            if not apply_engine.ready(port, owner['commit']):
                raise SessionError("Application readiness failed; rerun to resume with data retained")
        print("Tiếp tục cấu hình HTTPS; giữ nguyên dữ liệu và tài khoản...")
        ingress = https_ingress.install(domain, port, owner['commit'], recover=True)
        return {'status': 'ready-https', 'commit': owner['commit'], 'url': 'https://' + domain,
                'setupUrl': 'https://' + domain + '/setup', 'tls': 'verified',
                'resumed': True, 'volumesRetained': True, 'ingress': ingress}
    finally:
        os.close(fd)
