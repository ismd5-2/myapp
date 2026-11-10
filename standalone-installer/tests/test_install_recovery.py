"""Real generated private configs; no Docker, host services or data are changed."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import apply_engine
import deploy_engine
import install_recovery as recovery
import https_ingress
from install_session import SessionError


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.parent = Path(self.temp.name)
        self.root = self.parent / 'installation'
        self.domain = 'app.example.com'
        self.sha = 'a' * 40
        images = {'app': 'ghcr.io/ismd5/quangit-standalone@sha256:' + '1' * 64,
                  'mongodb': 'docker.io/library/mongo@sha256:' + '2' * 64,
                  'redis': 'docker.io/library/redis@sha256:' + '3' * 64}
        self.manifest = {'version': '1.71.1', 'commit': self.sha, 'registryImages': images}
        self.statement = copy.deepcopy(self.manifest)
        report = {'domain': self.domain, 'host': {'os': 'ubuntu', 'version': '24.04',
                  'arch': 'x86_64', 'aaPanel': False, 'nginx': 'system', 'appPort': '39080'}}
        self.plan = deploy_engine.make_plan(self.manifest, report)
        deploy_engine.prepare(self.plan, self.root)
        self.owner = {'schemaVersion': 1, 'owner': 'quangit-standalone-installer',
                      'project': 'quangit-standalone', 'commit': self.sha, 'installId': 'b' * 32}
        self.write('owner.json', self.owner)
        apply_engine.journal(self.root, state='ready-local', step='health',
                             install_id=self.owner['installId'], plan=self.plan)

    def write(self, name, data):
        p = self.root / name
        p.write_text(json.dumps(data))
        p.chmod(0o600)

    def validate(self, domain=None, statement=None, manifest=None, docker=None):
        with patch.object(apply_engine, 'docker', side_effect=docker or (lambda *_a, **_k: '')):
            return recovery.validate(self.root, domain or self.domain,
                                     statement or self.statement, manifest or self.manifest)

    def test_generated_install_is_reused_without_changing_a_single_byte(self):
        before = {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        owner, plan = self.validate()
        self.assertEqual(owner, self.owner)
        self.assertEqual(plan, self.plan)
        self.assertEqual(before, {str(p.relative_to(self.root)): p.read_bytes()
                                 for p in self.root.rglob('*') if p.is_file()})

    def test_wrong_domain_commit_and_install_identity_are_rejected(self):
        with self.assertRaises(SessionError):
            self.validate(domain='other.example.com')
        altered = copy.deepcopy(self.statement)
        altered['commit'] = 'c' * 40
        with self.assertRaises(SessionError):
            self.validate(statement=altered)
        self.owner['installId'] = 'd' * 32
        self.write('owner.json', self.owner)
        with self.assertRaises(SessionError):
            self.validate()

    def test_changed_image_and_compose_are_rejected_before_docker(self):
        altered = copy.deepcopy(self.manifest)
        altered['registryImages']['app'] = altered['registryImages']['app'][:-1] + 'f'
        with self.assertRaises(SessionError):
            self.validate(manifest=altered)
        config = json.loads((self.root / 'compose.json').read_text())
        config['services']['mongodb']['ports'] = ['27017:27017']
        self.write('compose.json', config)
        with self.assertRaises(apply_engine.ApplyError):
            self.validate()

    def test_changed_secrets_are_not_silently_regenerated(self):
        p = self.root / 'secrets/mongo-app-password'
        p.write_text('wrong-secret')
        with self.assertRaises(apply_engine.ApplyError):
            self.validate()
        self.assertEqual(p.read_text(), 'wrong-secret')

    def test_symlinks_and_public_metadata_permissions_are_rejected(self):
        p = self.root / 'owner.json'
        p.chmod(0o644)
        with self.assertRaises(SessionError):
            self.validate()
        p.chmod(0o600)
        target = self.parent / 'foreign-secret'
        target.write_text('must not read or alter')
        secret = self.root / 'secrets/app.env'
        secret.unlink()
        secret.symlink_to(target)
        with self.assertRaises(SessionError):
            self.validate()
        self.assertEqual(target.read_text(), 'must not read or alter')

    def test_foreign_project_volume_is_never_adopted(self):
        def docker(args, **kwargs):
            if args[:2] == ['volume', 'ls']:
                return 'quangit-standalone_mongo_data'
            if args[:2] == ['volume', 'inspect']:
                return json.dumps([{'Labels': {'com.docker.compose.project': 'foreign'}}])
            return ''
        with self.assertRaises(SessionError):
            self.validate(docker=docker)

    def test_unknown_prefixed_volume_is_rejected(self):
        with self.assertRaises(SessionError):
            self.validate(docker=lambda args, **kw: 'quangit-standalone_foreign' if args[:2] == ['volume', 'ls'] else '')

    def failed_https(self):
        state = self.parent / 'https-state'
        state.mkdir(mode=0o755)
        private = state / 'private'
        private.mkdir(mode=0o700)
        site = self.parent / 'site.conf'
        renewal = self.parent / 'renewal.conf'
        units = self.parent / 'units'
        units.mkdir()
        for name, value in {
            'owner.json': {'domain': self.domain, 'commit': self.sha, 'site': str(site)},
            'failure.json': {'status': 'manual-recovery-required', 'volumesRetained': True},
        }.items():
            p = private / name
            p.write_text(json.dumps(value))
            p.chmod(0o600)
        return state, site, renewal, units

    def test_failed_https_checkpoint_is_archived_without_touching_app_or_secrets(self):
        state, site, renewal, units = self.failed_https()
        before = (self.root / 'secrets/app.env').read_bytes()
        with patch.object(https_ingress, 'context', return_value=('/usr/sbin/nginx', self.parent)), patch.object(
            https_ingress.shutil, 'which', return_value='/usr/bin/certbot'
        ):
            for _ in range(2):
                self.assertFalse(https_ingress.retry_failed_ingress(
                    state, self.domain, self.sha, site, renewal, units))
        self.assertTrue(state.exists())
        self.assertTrue((state / 'private/failure.json').exists())
        archived = list((state / 'private/attempts').iterdir())
        self.assertEqual(len(archived), 2)
        self.assertTrue(all((p / 'failure.json').exists() for p in archived))
        self.assertEqual(before, (self.root / 'secrets/app.env').read_bytes())

    def test_https_wrong_owner_and_conflicting_site_block_before_archiving(self):
        state, site, renewal, units = self.failed_https()
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, 'foreign.example.com', self.sha, site, renewal, units)
        self.assertTrue(state.exists())
        site.write_text('foreign change')
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        self.assertEqual(site.read_text(), 'foreign change')
        self.assertTrue(state.exists())

    def test_foreign_certificate_is_never_adopted_by_a_matching_name(self):
        state, site, renewal, units = self.failed_https()
        renewal.write_text('authenticator = nginx\n')
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        self.assertTrue(state.exists())
        self.assertEqual(renewal.read_text(), 'authenticator = nginx\n')


if __name__ == '__main__':
    unittest.main()
