"""Isolated tests. Never execute apt/dnf/rpm or modify the host."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import os_provision as p

ENTRY = Path(p.__file__)
COMMIT = 'a' * 40


class ProvisionFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='qit-provision-test-')
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.write('etc/os-release', 'ID=ubuntu\nVERSION_ID="24.04"\n')
        self.write('proc/meminfo', 'MemAvailable: 4194304 kB\n')
        self.write('tmp/quangit-installer-fixture/disk-kb', '16777216\n')
        self.write('tmp/quangit-installer-fixture/arch', 'x86_64\n')
        self.write('tmp/quangit-installer-fixture/sockets', '')
        self.write('etc/quangit/standalone-lab.marker', 'QUANGIT_STANDALONE_LAB_ONLY=1\n').chmod(0o600)
        self.write('run/lock/.keep', '')
        self.write('var/lib/.keep', '')
        self.write('etc/apt/keyrings/.keep', '')
        self.write('etc/apt/sources.list.d/.keep', '')
        self.write('etc/pki/rpm-gpg/.keep', '')
        self.write('etc/yum.repos.d/.keep', '')
        self.write('trusted/docker-key', b'FAKE DOCKER TEST KEY\n' * 50).chmod(0o600)
        self.key = self.root / 'trusted/docker-key'
        self.digest = hashlib.sha256(self.key.read_bytes()).hexdigest()
        self.env = {**os.environ, 'QUANGIT_INSTALLER_TESTING': '1',
                    'QUANGIT_INSTALLER_TEST_ROOT': str(self.root)}

    def write(self, file, content):
        path = self.root / file
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content.encode() if isinstance(content, str) else content)
        return path

    def host(self, os_id='ubuntu', version='24.04', *, docker=False, compose=False):
        self.write('etc/os-release', f'ID={os_id}\nVERSION_ID="{version}"\n')
        if docker:
            self.write('tmp/quangit-installer-fixture/docker-present', 'yes')
        if compose:
            self.write('tmp/quangit-installer-fixture/compose-present', 'yes')

    def run_cli(self, *args):
        return subprocess.run([sys.executable, str(ENTRY), '--domain', 'lab.example.com',
                               *args], text=True, capture_output=True, env=self.env, timeout=50)

    def apply_cli(self, version, keyhash=None, planhash=None, domain='lab.example.com', **kwargs):
        keyhash = keyhash or self.digest
        cli_args = ["--cli-version", kwargs["cli_version"]] if "cli_version" in kwargs else []
        if planhash is None:
            res = self.run_cli(
                "--dry-run", "--json", "--engine-version", version, "--key-sha256", keyhash, *cli_args
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            planhash = json.loads(res.stdout)['approvalDigest']
        args = ['--apply', '--experimental-lab', '--engine-version', version,
                '--key-sha256', keyhash, '--trusted-key', str(self.key),
                '--approve-plan', planhash,
                '--confirm', f'INSTALL-DOCKER-LAB:{self.os_version()}:{domain}']
        return self.run_cli(*args, *cli_args)

    def os_version(self):
        f = (self.root / 'etc/os-release').read_text()
        x = dict(line.strip().split('=', 1) for line in f.splitlines())
        return x['ID'] + ':' + x['VERSION_ID'].strip('"')

    def test_profiles_have_stable_approval_digest_and_no_disk_writes(self):
        for id_, ver in [('ubuntu', '22.04'), ('ubuntu', '24.04'), ('ubuntu', '26.04'),
                         ('debian', '12'), ('debian', '13'), ('almalinux', '9.8')]:
            with self.subTest(os=id_):
                self.host(id_, ver)
                before = sorted(p.relative_to(self.root) for p in self.root.rglob('*'))
                a = self.run_cli('--dry-run', '--json')
                b = self.run_cli('--dry-run', '--json')
                self.assertEqual(a.returncode, 0, a.stderr)
                self.assertEqual(a.stdout, b.stdout)
                j = json.loads(a.stdout)
                self.assertEqual(j['action'], 'install-after-approval')
                self.assertFalse(j['changesApplied'])
                self.assertEqual(len(j['approvalDigest']), 64)
                self.assertEqual(before, sorted(p.relative_to(self.root) for p in self.root.rglob('*')))

    def test_only_approved_os_versions(self):
        for id_, ver in [('almalinux', '8.10'), ('debian', '11'), ('ubuntu', '20.04'), ('rocky', '9.3')]:
            with self.subTest(os=id_):
                self.host(id_, ver)
                r = self.run_cli('--dry-run', '--json')
                self.assertEqual(r.returncode, 3)
                self.assertEqual(json.loads(r.stdout)['status'], 'blocked')

    def test_mock_apt_first_install_and_no_package_invocation(self):
        r = self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)['status'], 'fixture-simulated')
        self.assertEqual((self.root/'etc/apt/sources.list.d/quangit-docker.sources').read_text().splitlines()[2], 'Suites: noble')
        key = self.root/'etc/apt/keyrings/quangit-docker.asc'
        self.assertEqual(key.read_bytes(), self.key.read_bytes())
        self.assertEqual(key.stat().st_mode & 0o777, 0o644)
        self.assertEqual(json.loads((self.root/'var/lib/quangit-standalone-provision/state.json').read_text())['state'], 'fixture-simulated')
        self.assertFalse((self.root/'var/lib/docker').exists())
        self.assertEqual(self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble').returncode, 3)

    def test_mock_dnf_first_install_preserves_selinux(self):
        self.host('almalinux', '9.8')
        self.write('tmp/quangit-installer-fixture/selinux', 'Enforcing')
        r = self.apply_cli("3:29.8.2-1.el9", cli_version="1:29.8.2-1.el9")
        self.assertEqual(r.returncode, 0, r.stderr)
        repo = (self.root/'etc/yum.repos.d/quangit-docker.repo').read_text()
        self.assertIn('gpgcheck=1', repo)
        self.assertIn('gpgkey=file:///etc/pki/rpm-gpg/QUANGIT-DOCKER-KEY', repo)
        self.assertEqual((self.root/'tmp/quangit-installer-fixture/selinux').read_text(), 'Enforcing')

    def test_dnf_missing_cli_pin_fails_before_repository_write(self):
        self.host("almalinux", "9.8")
        result = self.apply_cli("3:29.9.3-1.el9")
        self.assertEqual(result.returncode, 3)
        self.assertIn("CLI", result.stderr)
        self.assertFalse((self.root / "etc/yum.repos.d/quangit-docker.repo").exists())
        self.assertFalse((self.root / "var/lib/quangit-standalone-provision").exists())

    def test_cli_pin_is_bound_to_plan_and_commands_preserve_epochs(self):
        report = {
            "status": "pass",
            "domain": "lab.example.com",
            "host": {
                "os": "almalinux",
                "version": "9.8",
                "arch": "x86_64",
                "selinux": "Enforcing",
                "osFamily": "rhel",
                "packageManager": "dnf",
                "dockerRepo": "centos",
                "codename": "el9",
                "osSupported": True,
            },
            "docker": {"action": "install-after-approval"},
        }
        plan = p.profile_plan(report, "3:29.9.3-1.el9", self.digest, "1:29.9.3-1.el9")
        changed = p.profile_plan(report, "3:29.9.3-1.el9", self.digest, "2:29.9.3-1.el9")
        self.assertNotEqual(plan["approvalDigest"], changed["approvalDigest"])
        commands = p.commands_for(plan)
        self.assertIn("docker-ce-3:29.9.3-1.el9", commands[1])
        self.assertIn("docker-ce-cli-1:29.9.3-1.el9", commands[1])
        self.assertNotIn("docker-ce-cli-3:29.9.3-1.el9", commands[1])
        with self.assertRaises(p.ProvisionError):
            p.profile_plan(report, "3:29.9.3-1.el9", self.digest, "1:29.9.2-1.el9")
        with self.assertRaises(p.ProvisionError):
            p.profile_plan(report, "3:29.9.3-1.el9", self.digest, "1:29.9.3-1.el9;echo")

    def test_wrong_approval_has_no_package_write(self):
        r = self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble', planhash='f'*64)
        self.assertEqual(r.returncode, 3)
        self.assertIn('digest', r.stderr.lower())
        self.assertFalse((self.root/'var/lib/quangit-standalone-provision').exists())

    def test_bad_key_pin_blocks_before_repo_created(self):
        bad = 'f'*64
        r = self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble', keyhash=bad)
        self.assertEqual(r.returncode, 3)
        self.assertFalse((self.root/'etc/apt/keyrings/quangit-docker.asc').exists())

    def test_does_not_adopt_existing_docker_data(self):
        self.write('var/lib/docker/important', 'do not touch')
        r = self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble')
        self.assertEqual(r.returncode, 3)
        self.assertEqual((self.root/'var/lib/docker/important').read_text(), 'do not touch')

    def test_existing_docker_never_reinstalled(self):
        self.host('ubuntu', '24.04', docker=True, compose=True)
        self.assertEqual(json.loads(self.run_cli('--dry-run', '--json').stdout)['action'], 'reuse-existing')
        self.assertEqual(self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble').returncode, 3)

    def test_missing_compose_blocks_automatic_docker_replacement(self):
        self.host('debian', '12', docker=True)
        plan = json.loads(self.run_cli('--dry-run', '--json').stdout)
        self.assertEqual(plan['action'], 'manual-compose-plugin-review')
        self.assertEqual(self.apply_cli('5:29.8.2-1~debian.12~bookworm').returncode, 3)

    def test_existing_fleet_blocks_before_package_changes(self):
        self.write('tmp/quangit-installer-fixture/existing-fleet', 'present')
        r = self.run_cli('--apply', '--experimental-lab', '--engine-version', '5:29.8.2-1~ubuntu.24.04~noble')
        self.assertEqual(r.returncode, 3)
        self.assertFalse((self.root/'var/lib/quangit-standalone-provision').exists())

    def test_malicious_version_and_no_marker_fail_closed(self):
        self.assertEqual(self.run_cli('--dry-run', '--engine-version', '5:29.8;rm -rf /').returncode, 3)
        (self.root/'etc/quangit/standalone-lab.marker').unlink()
        r = self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble')
        self.assertEqual(r.returncode, 3)

    def test_key_parser_rejects_extra_primary(self):
        raw = 'pub:::::::::\nfpr:::::::::9DC858229FC7DD38854AE2D88D81803C0EBFCD88:\n'
        self.assertEqual(p.primary_fingerprint(raw), p.DEB_FPR)
        with self.assertRaises(p.ProvisionError):
            p.primary_fingerprint(raw + raw)
        with self.assertRaises(p.ProvisionError):
            p.primary_fingerprint('fpr:::::::::BAD:')

    def test_distro_repo_scoped_to_own_key(self):
        key, src, data = p.repo_files('apt', 'debian', 'trixie')
        self.assertIn('Signed-By: ' + key, data)
        self.assertTrue(src.endswith('quangit-docker.sources'))
        key, src, data = p.repo_files('dnf', 'centos', 'el9')
        self.assertIn('gpgcheck=1', data)
        self.assertNotIn('gpgcheck=0', data)
        self.assertIn('gpgkey=file://' + key, data)
        self.assertTrue(src.endswith('quangit-docker.repo'))

    def test_preexisting_repo_is_never_overwritten(self):
        self.write('etc/apt/sources.list.d/docker.sources', 'keep me')
        self.assertEqual(self.apply_cli('5:29.8.2-1~ubuntu.24.04~noble').returncode, 3)
        self.assertEqual((self.root/'etc/apt/sources.list.d/docker.sources').read_text(), 'keep me')

    def test_dependency_report_contract_carries_validated_host_profile(self):
        for os_id, version, manager, repository in (
            ("ubuntu", "24.04", "apt", "ubuntu"),
            ("debian", "13", "apt", "debian"),
            ("almalinux", "9.8", "dnf", "centos"),
        ):
            with self.subTest(os=os_id, version=version):
                self.host(os_id, version)
                with patch.dict(os.environ, self.env):
                    report = p.build_report("lab.example.com")
                self.assertEqual(report["status"], "pass")
                self.assertTrue(report["host"]["osSupported"])
                self.assertEqual(report["host"]["packageManager"], manager)
                self.assertEqual(report["host"]["dockerRepo"], repository)
                self.assertEqual(p.profile_plan(report, None, None)["action"], "install-after-approval")

    def test_missing_lab_marker_fails_with_controlled_error_no_traceback(self):
        (self.root / "etc/quangit/standalone-lab.marker").unlink()
        result = self.apply_cli("5:29.8.2-1~ubuntu.24.04~noble")
        self.assertEqual(result.returncode, 3)
        self.assertIn("marker", result.stderr.lower())
        self.assertNotIn("Traceback", result.stderr)
        self.assertFalse((self.root / "var/lib/quangit-standalone-provision").exists())

    def test_command_argv_are_literal_no_shell(self):
        plan = p.profile_plan({'status':'pass', 'domain':'lab.example.com',
             'host': {'os':'ubuntu','version':'24.04','arch':'x86_64','selinux':'not-installed',
                      'osSupported': True, 'packageManager':'apt','dockerRepo':'ubuntu','codename':'noble'},
             'docker': {'action':'install-after-approval'}}, '5:29.8.2-1~ubuntu.24.04~noble', 'a'*64)
        argv = p.commands_for(plan)
        self.assertTrue(all(isinstance(v,list) for v in argv))
        self.assertTrue(all(v[0].startswith('/usr/bin/') for v in argv))
        self.assertFalse(any(';' in s for row in argv for s in row))


if __name__ == '__main__':
    unittest.main()
