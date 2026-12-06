"""Exercise both host helpers with disposable OpenSSH keys and authorized_keys files."""

from concurrent.futures import ThreadPoolExecutor
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch


script = Path(__file__).resolve().parents[2] / 'scripts/setup-ci-observer-ssh.py'
spec = importlib.util.spec_from_file_location('ci_observer_provision', script)
observer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(observer)


class ProvisionTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        self.lab = self.dir / 'lab'
        self.lab.mkdir()
        self.config = self.lab / 'observer.json'
        self.private = self.lab / 'observer-ed25519'
        self.prod = self.dir / 'ssh' / 'authorized_keys'
        self.prod.parent.mkdir(mode=0o700)
        self.host_key = self.key('host')
        self.old = self.key('original') + ' legacy-operator'
        self.prod.write_text(self.old)
        self.events = []
        self.network = True

    def key(self, name):
        path = self.dir / name
        subprocess.run(['/usr/bin/ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', str(path)], check=True)
        return observer.public_key(path.with_suffix('.pub').read_text())

    def probe(self, config):
        actual = observer.public_key(subprocess.check_output(
            ['/usr/bin/ssh-keygen', '-y', '-f', config['key']], text=True))
        record = f'{observer.FORCED} {actual} {observer.MARKER}'
        if not self.network or record not in self.prod.read_text().splitlines():
            raise ValueError('observer_broker_probe_failed')
        name = 'production.internal' if config['port'] == 22 else '[production.internal]:9222'
        self.assertEqual(Path(config['knownHosts']).read_text(), f'{name} {self.host_key}\n')

    def remote(self, target, script, action, data=None):
        self.events.append((target, action))
        if target == 'production':
            self.assertEqual(script, observer.PROD_HELPER)
            if action == 'host-key':
                return {'hostKey': self.host_key}
            self.assertEqual(action, 'enroll')
            return observer.enroll(data['publicKey'], self.prod)
        self.assertEqual(target, 'quangpro')
        self.assertEqual(script, observer.LAB_HELPER)
        return observer.lab_setup(action, data, self.lab, self.probe)

    def setup_pair(self, port=9222):
        return observer.setup('quangpro', 'production', 'production.internal', port, self.remote)

    def test_fresh_setup_and_repeat_preserve_authorization(self):
        self.assertEqual(self.setup_pair(), {'status': 'configured'})
        key, config, authorized = [path.read_bytes() for path in (self.private, self.config, self.prod)]
        self.assertEqual(self.private.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.config.stat().st_mode & 0o777, 0o600)
        self.assertTrue(authorized.startswith((self.old + '\n').encode()))
        self.assertEqual(authorized.count(observer.MARKER.encode()), 1)
        self.events.clear()
        self.assertEqual(self.setup_pair(), {'status': 'existing'})
        self.assertEqual(self.events, [('production', 'host-key'), ('quangpro', 'prepare')])
        self.assertEqual([path.read_bytes() for path in (self.private, self.config, self.prod)],
                         [key, config, authorized])

    def test_parallel_setup_converges_on_one_key(self):
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(lambda _: self.setup_pair(), range(2)))
        self.assertEqual(sorted(item['status'] for item in results), ['configured', 'existing'])
        self.assertEqual(self.prod.read_text().count(observer.MARKER), 1)

    def test_failure_during_probe_leaves_same_key_for_retry(self):
        self.network = False
        with self.assertRaisesRegex(ValueError, 'observer_broker_probe_failed'):
            self.setup_pair()
        key = self.private.read_bytes()
        self.assertFalse(self.config.exists())
        self.network = True
        self.assertEqual(self.setup_pair(), {'status': 'configured'})
        self.assertEqual(self.private.read_bytes(), key)
        self.assertEqual(self.prod.read_text().count(observer.MARKER), 1)

    def test_changed_pin_and_revoked_key_are_not_overwritten(self):
        self.setup_pair(22)
        first = self.host_key
        self.host_key = self.key('different-host')
        with self.assertRaisesRegex(ValueError, 'observer_existing_host_pin_mismatch'):
            self.setup_pair(22)
        self.host_key = first
        self.prod.write_text(self.old + '\n')
        self.events.clear()
        with self.assertRaisesRegex(ValueError, 'observer_broker_probe_failed'):
            self.setup_pair(22)
        self.assertEqual(self.events, [('production', 'host-key'), ('quangpro', 'prepare')])
        self.assertNotIn(observer.MARKER, self.prod.read_text())

    def test_management_commands_keep_pinned_ssh_and_fixed_helper(self):
        with patch.object(observer, 'command', return_value='{"status":"existing"}') as execute:
            self.assertEqual(observer.invoke('root@production', observer.PROD_HELPER, 'host-key'),
                             {'status': 'existing'})
            args = execute.call_args.args[0]
            self.assertIn('StrictHostKeyChecking=yes', args)
            self.assertEqual(args[-4:], ['root@production', '/usr/bin/python3', observer.PROD_HELPER, 'host-key'])
            observer.invoke('quangpro', observer.LAB_HELPER, 'prepare', {'host': 'internal', 'port': 22})
            args, payload, _ = execute.call_args.args
            self.assertEqual(args[-7:], ['quangpro', 'sudo', '-n', '--', '/usr/bin/python3',
                                        observer.LAB_HELPER, 'prepare'])
            self.assertIn('"host": "internal"', payload)
            with self.assertRaisesRegex(ValueError, 'observer_management_target_invalid'):
                observer.invoke('-oProxyCommand=cat', observer.LAB_HELPER, 'prepare')

    def test_authorized_key_conflicts_and_symlink_rejected(self):
        requested = self.key('requested')
        self.prod.write_text(requested.replace(' ', '\t', 1) + ' other-command\n')
        with self.assertRaisesRegex(ValueError, 'observer_authorized_key_conflict'):
            observer.enroll(requested, self.prod)
        self.prod.write_text(f'{observer.FORCED} {self.key("other")} {observer.MARKER}\n')
        with self.assertRaisesRegex(ValueError, 'observer_authorized_key_conflict'):
            observer.enroll(requested, self.prod)
        original = self.prod.with_name('original-keys')
        self.prod.rename(original)
        self.prod.symlink_to(original)
        with self.assertRaises(OSError):
            observer.enroll(requested, self.prod)
        with self.assertRaisesRegex(ValueError, 'observer_public_key_invalid'):
            observer.enroll(requested + '\ncommand="injected"', original)


class HttpsIngressTest(unittest.TestCase):
    def test_https_probe_retries_until_reloaded_workers_serve_the_route(self):
        with patch.object(observer, 'command', side_effect=['404', '405', '401']) as command:
            with patch.object(observer.time, 'sleep') as sleep:
                observer.probe_https('lab.example.com')
        self.assertEqual(command.call_count, 3)
        sleep.assert_called_once_with(0.5)
        self.assertIn('--resolve', command.call_args_list[0].args[0])
        self.assertIn('--data-binary', command.call_args_list[2].args[0])

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.site = Path(temp.name) / 'quangit-standalone.conf'
        self.domain = 'lab.example.com'
        self.original = ('server {\n    listen 80;\n    server_name lab.example.com;\n}\n'
                         'server {\n    listen 443 ssl;\n    server_name lab.example.com;\n'
                         '    location / { proxy_pass http://127.0.0.1:3000; }\n}\n')
        self.site.write_text(self.original)
        self.site.chmod(0o644)
        self.activations = []

    def activate(self):
        self.activations.append(self.site.read_text())

    def install(self, domain=None, probe=lambda domain: None):
        return observer.https_ingress(domain or self.domain, self.site, self.activate, probe)

    def test_only_the_owned_tls_server_gets_one_webhook_location(self):
        self.assertEqual(self.install(), {'status': 'configured'})
        after = self.site.read_text()
        self.assertEqual(after.replace(observer.HTTPS_LOCATION, ''), self.original)
        self.assertIn('server_name lab.example.com;\n' + observer.HTTPS_LOCATION, after.split('listen 443 ssl;')[1])
        self.assertEqual(self.site.stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.install(), {'status': 'existing'})
        self.assertEqual(self.activations, [after])

    def test_wrong_domain_and_existing_route_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'observer_ingress_site_mismatch'):
            self.install('other.example.com')
        conflict = self.original.replace('    location / {', '    location = /github/workflow {')
        self.site.write_text(conflict)
        with self.assertRaisesRegex(ValueError, 'observer_ingress_route_conflict'):
            self.install()
        self.assertEqual(self.site.read_text(), conflict)
        self.assertEqual(self.activations, [])

    def test_failed_https_probe_restores_the_existing_site(self):
        def denied(domain):
            raise ValueError('observer_ingress_probe_failed')

        with self.assertRaisesRegex(ValueError, 'observer_ingress_probe_failed'):
            self.install(probe=denied)
        self.assertEqual(len(self.activations), 2)
        self.assertIn(observer.HTTPS_LOCATION, self.activations[0])
        self.assertEqual(self.activations[1], self.original)
        self.assertEqual(self.site.read_text(), self.original)

    def test_ensure_uses_the_lab_management_channel_for_https(self):
        args = ['observer', 'ensure', '--quangpro', 'lab', '--production', 'production',
                '--broker-host', 'production.example.com', '--https-domain', self.domain]
        with patch.object(observer.sys, 'argv', args), \
             patch.object(observer, 'setup', return_value={'status': 'existing'}), \
             patch.object(observer, 'invoke', return_value={'status': 'configured'}) as invoke:
            self.assertEqual(observer.main(), {'status': 'existing', 'httpsIngress': 'configured'})
            invoke.assert_called_once_with('lab', observer.LAB_HELPER, 'https-ingress', {'domain': self.domain})


if __name__ == '__main__':
    unittest.main()
