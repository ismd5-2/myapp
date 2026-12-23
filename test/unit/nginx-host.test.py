import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('nginx_host', Path(__file__).resolve().parents[2] / 'scripts/nginx-manager-host.py')
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)


class NginxHostTest(unittest.TestCase):
    def test_source_install_configures_only_app_once_and_rolls_back(self):
        domain = 'app.example.org'
        url = 'https://' + domain
        neighbor = 'server { server_name other.example.org; location / { proxy_pass http://127.0.0.1:3100; } }\n'
        original = neighbor + (
            'server {\n server_name app.example.org;\n # proxy_pass_header X-Accel-Buffering;\n'
            ' location / { proxy_pass http://127.0.0.1:3100; }\n'
            ' location ^~ /api/ { deny 192.0.2.0/24; add_header Foo "}"; proxy_pass http://127.0.0.1:3100; }\n}\n'
        )
        candidate = original.replace('3100; }\n}', '3100; proxy_pass_header X-Accel-Buffering; }\n}')
        self.assertEqual(host.notifyvn_route(original, domain, 3100), candidate)
        self.assertIsNone(host.notifyvn_route(original, domain, 3000))
        self.assertIsNone(host.notifyvn_route(original, 'wrong.example.org', 3100))
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            host.notifyvn_route(original, None, 3100)
        self.assertIsNone(host.notifyvn_route(original.replace(domain, domain + ' alias.test'), domain, 3100))
        self.assertIsNone(host.notifyvn_route('# ' + neighbor, 'other.example.org', 3100))
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            binary = str(root / 'nginx')
            Path(binary).touch()
            path = root / 'app.conf'
            dump = '# configuration file ' + str(path) + ':\n' + original
            path.write_text(original)
            path.chmod(0o640)
            with (
                patch.object(host, 'NGINX_SITES', {binary: (root,)}),
                patch.object(host, 'trusted', side_effect=lambda path: Path(path)),
                patch.object(host, 'policy', return_value={}),
                patch.object(host.os, 'geteuid', return_value=0),
                patch.object(host, 'command', return_value=(0, dump)) as command,
            ):
                self.assertEqual(host.setup_notifyvn(url, 3100), 'configured')
                self.assertEqual(path.read_text(), candidate)
                self.assertEqual(path.stat().st_mode & 0o777, 0o640)
                self.assertEqual(host.setup_notifyvn(url, 3100), 'current')
                self.assertEqual([call.args[0][1:] for call in command.call_args_list],
                                 [['-T'], ['-t'], ['-s', 'reload'], ['-T']])
                path.write_text(original)
                command.return_value = (0, dump + 'proxy_ignore_headers X-Accel-Buffering;')
                self.assertEqual(host.setup_notifyvn(url, 3100), 'custom-header-policy')
                for failure in ([(0, dump), ValueError('test')], [(0, dump), (0, ''), ValueError('reload'),
                                                                    (0, ''), (0, '')]):
                    command.side_effect = failure
                    with self.assertRaises(ValueError):
                        host.setup_notifyvn(url, 3100)
                    self.assertEqual(path.read_text(), original)
                with patch.object(host.os, 'geteuid', return_value=1000):
                    self.assertEqual(host.setup_notifyvn(url, 3100), 'requires-root')
                with patch.object(host, 'policy', return_value={'autoProvision': False}):
                    self.assertEqual(host.setup_notifyvn(url, 3100), 'disabled')

    def test_installer_and_manager_routes_do_not_bypass_auth_or_duplicate(self):
        domain = 'app.example.org'
        config = host.https_config(domain, 'http://127.0.0.1:3100', app=True)
        self.assertEqual(config.count('proxy_buffering off;'), 1)
        self.assertEqual(config.count('proxy_set_header Host $host;'), 2)
        self.assertEqual(host.notifyvn_route(config, domain, 3100), config)
        self.assertNotIn(host.NOTIFYVN_PATH, host.https_config(domain, 'http://127.0.0.1:3100'))
        self.assertNotIn(host.NOTIFYVN_PATH, host.https_config(domain))
        for name, port in [('nginx.ismd5.conf.example', 3000), ('nginx.lb-a.https.example', 13000)]:
            template = (Path(__file__).resolve().parents[2] / 'deploy' / name).read_text()
            site = 'server { server_name app.example.org;\n' + template + '}\n'
            self.assertEqual(site.count('proxy_buffering off;'), 1)
            self.assertEqual(host.notifyvn_route(site, domain, port), site)
        site = 'server { server_name test.example; location / { proxy_pass http://localhost:3000/; } }'
        self.assertIn(host.NOTIFYVN_PASS, host.notifyvn_route(site, None, 3000))

    def test_cloudflare_trust_scope_and_forwarded_header_are_idempotent(self):
        path = '/etc/nginx/ismd5-cloudflare-real-ip-fixture.inc'
        redirect = 'server {\n    listen 80;\n    server_name example.com;\n    return 301 https://example.com;\n}\n'
        proxy = ('server {\n    listen 443 ssl;\n    server_name example.com;\n'
                 '    proxy_set_header X-Real-IP $remote_addr;\n'
                 '    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n'
                 '    location / { proxy_pass http://127.0.0.1:3000; }\n}\n')
        neighbor = proxy.replace('example.com', 'neighbor.example')
        original = redirect + proxy + neighbor
        updated = host.cloudflare_real_ip_vhost(original, 'example.com', path)
        self.assertTrue(updated.startswith(redirect))
        self.assertTrue(updated.endswith(neighbor))
        self.assertIn(f'    include {path};\n    proxy_set_header X-Forwarded-For $remote_addr;', updated)
        self.assertEqual(host.cloudflare_real_ip_vhost(updated, 'example.com', path), updated)
        for bad in (
            original.replace('server_name example.com;', 'server_name example.com other.example;'),
            original.replace('    proxy_set_header X-Real-IP', '    real_ip_header X-Real-IP;\n    proxy_set_header X-Real-IP'),
            original.replace('location / {', '    proxy_set_header X-Forwarded-For $remote_addr;\n    location / {'),
        ):
            with self.assertRaisesRegex(ValueError, 'cloudflare_real_ip_vhost_'):
                host.cloudflare_real_ip_vhost(bad, 'example.com', path)

    def test_migrated_cloudflare_include_reused_and_rolled_back(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            vhost, receipt = root / 'site.conf', root / 'receipt'
            old = root / 'quangit-cloudflare-real-ip-abc.inc'
            current = root / 'ismd5-cloudflare-real-ip-abc.inc'
            content = ('server {\n    server_name example.com;\n'
                       f'    include {old};\n    proxy_set_header X-Forwarded-For $remote_addr;\n'
                       '    location / { proxy_pass http://127.0.0.1:3000; }\n}\n')
            vhost.write_text(content)
            cfg = {'binary': 'nginx', 'config': 'nginx.conf'}
            original = host.LEGACY_REAL_IP_MARKER + '\nold\n'
            with (
                patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
                patch.object(host, 'command', return_value=(0, f'# configuration file {vhost}:\n')),
                patch.object(host, 'fetch_cloudflare_real_ip_include',
                             return_value=host.CLOUDFLARE_REAL_IP_MARKER + '\nnew\n'),
                patch.object(host, 'test_config', return_value={'valid': False}) as check,
                patch.object(host, 'worker_ids', return_value={'123'}),
                patch.object(host, 'origin_probes'),
                patch.object(host, 'config_postflight') as post,
            ):
                def refresh():
                    return host.apply_cloudflare_real_ip(cfg, 'example.com', vhost, current, receipt)

                old.write_text('# custom\n')
                with self.assertRaisesRegex(ValueError, 'include_conflict'):
                    refresh()
                old.write_text(original)
                for invalid in (content + f'    include {current};\n', content + f'    include {old};\n'):
                    vhost.write_text(invalid)
                    with self.assertRaisesRegex(ValueError, 'vhost_conflict'):
                        refresh()
                vhost.write_text(content)
                with self.assertRaisesRegex(ValueError, 'configuration_test_failed'):
                    refresh()
                self.assertEqual(old.read_text(), original)
                self.assertFalse(receipt.exists())
                check.return_value = {'valid': True}
                self.assertEqual(refresh(), 'applied')
                self.assertEqual(refresh(), 'current')
                post.assert_called_once()
                self.assertEqual(vhost.read_text(), content)
                self.assertEqual(old.read_text(), host.LEGACY_REAL_IP_MARKER + '\nnew\n')
                self.assertFalse(current.exists())

    def test_retire_only_exact_managed_legacy_pair_after_new_timer_is_active(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(host, 'HTTPS_UNITS', Path(directory)) as units,
            patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
            patch.object(host, 'command', return_value=(0, '')) as run,
        ):
            host.cloudflare_real_ip_timer()
            def copy_pair():
                for suffix in ('.service', '.timer'):
                    content = (units / (host.CLOUDFLARE_REAL_IP_UNIT + suffix)).read_text()
                    (units / (host.LEGACY_REAL_IP_UNIT + suffix)).write_text(content.replace('ISMD5', 'QuangIT'))

            def disabled():
                return any(c.args[0][1] == 'disable' for c in run.call_args_list)
            self.assertFalse(disabled())
            copy_pair()
            (units / (host.LEGACY_REAL_IP_UNIT + '.service')).write_text('# edited\n')
            host.cloudflare_real_ip_timer()
            self.assertFalse(disabled())
            copy_pair()
            run.return_value = (0, '/etc/systemd/system/override.conf')
            host.cloudflare_real_ip_timer()
            self.assertFalse(disabled())
            run.reset_mock()
            run.return_value = (0, '')
            host.cloudflare_real_ip_timer()
            self.assertEqual(run.call_args_list[1].args[0], ['systemctl', 'is-active', '--quiet',
                                                              host.CLOUDFLARE_REAL_IP_UNIT + '.timer'])
            run.assert_called_with(['systemctl', 'disable', '--now', host.LEGACY_REAL_IP_UNIT + '.timer'])

    def test_cloudflare_list_requires_valid_public_ipv4_and_ipv6_cidrs(self):
        result = {'ipv4_cidrs': ['104.16.0.0/13'], 'ipv6_cidrs': ['2606:4700::/32']}
        rendered = host.cloudflare_real_ip_include({'success': True, 'result': result})
        self.assertIn('set_real_ip_from 104.16.0.0/13;', rendered)
        self.assertIn('set_real_ip_from 2606:4700::/32;', rendered)
        self.assertIn('real_ip_header CF-Connecting-IP;\nreal_ip_recursive off;', rendered)
        for bad in (['0.0.0.0/0'], ['10.0.0.0/8'], ['104.16.0.1/13'], ['2606:4700::/32'], []):
            with self.assertRaisesRegex(ValueError, 'cloudflare_ip_feed_invalid'):
                host.cloudflare_real_ip_include({'success': True, 'result': {**result, 'ipv4_cidrs': bad}})

    def test_cloudflare_real_ip_rolls_back_vhost_and_trust_list_if_reload_postflight_fails(self):
        original = ('server {\n    server_name example.com;\n'
                    '    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n'
                    '    location / { proxy_pass http://127.0.0.1:3000; }\n}\n')
        with tempfile.TemporaryDirectory() as directory:
            vhost, include, receipt = (Path(directory) / name for name in ('site.conf', 'real-ip.inc', 'receipt'))
            vhost.write_text(original)
            before = {'binary': '/usr/sbin/nginx', 'config': '/etc/nginx/nginx.conf'}
            with (
                patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
                patch.object(host, 'command', return_value=(0, f'# configuration file {vhost}:\n')),
                patch.object(host, 'fetch_cloudflare_real_ip_include', return_value='candidate\n'),
                patch.object(host, 'test_config', return_value={'valid': True}),
                patch.object(host, 'worker_ids', return_value={'123'}),
                patch.object(host, 'origin_probes'),
                patch.object(host, 'config_postflight', side_effect=ValueError('configuration_postflight_failed')),
            ):
                with self.assertRaisesRegex(ValueError, 'configuration_postflight_failed'):
                    host.apply_cloudflare_real_ip(before, 'example.com', vhost, include, receipt)
                self.assertEqual(vhost.read_text(), original)
                self.assertFalse(include.exists())
                self.assertFalse(receipt.exists())

    def test_https_plan_rejects_duplicates_and_generates_isolated_http_and_tls_configs(self):
        domain = 'other.example.com'
        item = {'kind': 'system', 'state': 'active', 'capabilities': {'write': True},
                'test': {'valid': True}, 'binary': '/usr/sbin/nginx', 'config': '/etc/nginx/nginx.conf'}
        params = {'domain': domain, 'upstream': 'app'}
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(host, 'HTTPS_HOME', Path(directory) / 'acme'),
            patch.object(host, 'HTTPS_VHOSTS', Path(directory)),
            patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
            patch.object(host, 'policy', return_value={'upstreams': {'app': 'http://127.0.0.1:3000'}}),
            patch.object(host.os, 'access', return_value=True),
            patch.object(host, 'command', return_value=(0, '# configuration file /etc/nginx/old.conf:\n'
                         'server { listen 80; server_name example.com; }\n')) as command,
        ):
            detail = host.https_plan(item, 'https-issue', params)
            bootstrap = host.https_config(domain)
            active = host.https_config(domain, detail['address'])
            self.assertIn('/.well-known/acme-challenge/', bootstrap)
            self.assertNotIn('listen 443', bootstrap)
            self.assertIn('listen 443 ssl;', active)
            self.assertIn('return 301 https://other.example.com$request_uri;', active)
            self.assertIn('proxy_pass http://127.0.0.1:3000;', active)
            command.return_value = (0, '# configuration file /etc/nginx/old.conf:\n'
                                    'server { listen 80; server_name "OTHER.EXAMPLE.COM"; }\n')
            with self.assertRaisesRegex(ValueError, 'https_site_exists'):
                host.https_plan(item, 'https-issue', params)
            for bad in ('*.example.com', '127.0.0.1', 'a..example.com', 'a.example.com;'):
                with self.assertRaisesRegex(ValueError, 'https_invalid_domain'):
                    host.https_plan(item, 'https-issue', {**params, 'domain': bad})

    def test_https_issue_rolls_back_only_its_vhost_and_reuses_the_enrollment_on_retry(self):
        item = {'id': 'system'}
        params = {'domain': 'other.example.com', 'upstream': 'app', 'address': 'http://127.0.0.1:3000'}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'sites').mkdir()
            with (
                patch.object(host, 'HTTPS_HOME', root),
                patch.object(host, 'HTTPS_VHOSTS', root),
                patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
                patch.object(host, 'https_dirs', return_value=root),
                patch.object(host, 'https_timer'),
                patch.object(host, 'https_reload') as reload,
                patch.object(host, 'https_challenge'),
                patch.object(host, 'https_certbot', side_effect=ValueError('https_acme_validation_failed')) as certbot,
                patch.object(host, 'https_certificate', return_value=('a' * 64, 2000000000)),
                patch.object(host, 'https_verify') as verify,
            ):
                record, vhost, _ = host.https_paths(params['domain'])
                neighbor = root / 'existing.conf'
                neighbor.write_text('existing')
                with self.assertRaisesRegex(ValueError, 'https_acme_validation_failed'):
                    host.https_issue(item, params)
                self.assertFalse(vhost.exists())
                self.assertEqual(neighbor.read_text(), 'existing')
                self.assertEqual(json.loads(record.read_text())['failure'], 'https_acme_validation_failed')
                self.assertEqual(reload.call_count, 2)
                certbot.side_effect = None
                host.https_issue(item, params)
                self.assertIn('listen 443 ssl;', vhost.read_text())
                self.assertEqual(json.loads(record.read_text())['result'], 'https_issued')
                verify.assert_called_once_with(params['domain'], 'a' * 64)

    def test_https_renewal_preserves_last_verified_expiry_until_the_new_certificate_is_served(self):
        domain = 'other.example.com'
        row = {'domain': domain, 'upstream': 'app', 'fingerprint': 'a' * 64, 'expiresAt': 2000000000}
        item = {'id': 'system'}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'sites').mkdir()
            with (
                patch.object(host, 'HTTPS_HOME', root),
                patch.object(host, 'HTTPS_VHOSTS', root),
                patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
                patch.object(host, 'https_certbot') as certbot,
                patch.object(host, 'https_certificate', return_value=(row['fingerprint'], row['expiresAt'])) as cert,
                patch.object(host, 'https_reload') as reload,
                patch.object(host, 'https_verify') as verify,
            ):
                record, vhost, _ = host.https_paths(domain)
                vhost.write_text(host.https_config(domain, 'http://127.0.0.1:3000'))
                host.https_renew_site(item, row)
                certbot.assert_called_once_with('https-renew', domain)
                reload.assert_not_called()
                self.assertEqual(json.loads(record.read_text())['result'], 'https_current')
                cert.return_value = ('b' * 64, 2100000000)
                verify.side_effect = ValueError('https_served_certificate_mismatch')
                with self.assertRaisesRegex(ValueError, 'https_served_certificate_mismatch'):
                    host.https_renew_site(item, row)
                failed = json.loads(record.read_text())
                self.assertEqual(failed['expiresAt'], row['expiresAt'])
                self.assertEqual(failed['result'], 'https_renewal_failed')
                verify.side_effect = None
                host.https_renew_site(item, failed)
                self.assertEqual(reload.call_count, 2)
                self.assertEqual(json.loads(record.read_text())['expiresAt'], 2100000000)

    def test_blocklist_datagram_counts_owned_time_bucket_without_request_data(self):
        suffix = b'abcdef0123456789abcd'
        event = b'<190>Dec  9 03:42:18 qblock: blocklist_count ' + suffix + b' 1796794838.004'
        now = 1796794840
        self.assertEqual(host.blocklist_count_datagram(event, suffix, now), 1796794838 // 3600)
        self.assertIsNone(host.blocklist_count_datagram(event + b' GET /private', suffix, now))
        self.assertIsNone(host.blocklist_count_datagram(event, b'0' * 20, now))
        self.assertIsNone(host.blocklist_count_datagram(event, suffix, now + 630))

    def test_blocklist_observation_keeps_counter_separate_from_file_and_worker(self):
        site = 'example.test'
        candidate = '# URL Blocklist managed site example.test\n# URL Blocklist revision 10\n'
        policy = {'urlBlocklistBootstrap': site, 'config': True, 'existingConfig': True,
                  'probes': [{'url': 'https://example.test/health', 'resolve': 'example.test:443:127.0.0.1'}]}
        snapshot = {'asOf': 70, 'hours': {'499106': 1}}
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'blocklist.conf'
            with (
                patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
                patch.object(host, 'policy', return_value=policy),
                patch.object(host, 'blocklist_counter_snapshot', return_value=snapshot),
                patch.object(host, 'blocklist_config_path', return_value=target),
                patch.object(host, 'command') as command,
            ):
                self.assertEqual(host.read_blocklist_counter({'site': site})['configuration']['state'], 'missing')
                command.assert_not_called()
                target.write_text(candidate)
                command.side_effect = [(0, 'X-URL-Blocklist-Revision: 9\r\n\n200'), (0, '\n403')]
                result = host.dispatch('nginx-blocklist-counts', {'site': site})
                self.assertEqual(result['hours'], snapshot['hours'])
                self.assertEqual(result['configuration']['revision'], 10)
                self.assertEqual(result['configuration']['digest'], host.digest(candidate))
                self.assertEqual(result['configuration']['worker'], {'revision': 9, 'blocked': True})
                with self.assertRaisesRegex(ValueError, 'blocklist_counter_disabled'):
                    host.read_blocklist_counter({'site': 'other.test'})

    def test_managed_tls_template_enables_ssl_and_probes_the_named_host(self):
        policy = {'upstreams': {'app': 'http://127.0.0.1:3000'}, 'listenPorts': [443]}
        with (
            patch.object(host, 'policy', return_value=policy),
            patch.object(host, 'managed_tls_paths', return_value=['/etc/ssl/site.crt', '/etc/ssl/site.key']),
        ):
            _, candidate = host.validate_site({
                'key': 'cloudflare-site', 'domain': 'site.example.test', 'port': 443,
                'upstream': 'app', 'tlsProfile': 'fixture',
            })
        self.assertIn('listen 443 ssl;\n', candidate)
        self.assertIn('ssl_certificate /etc/ssl/site.crt;\n', candidate)
        revision = candidate.split('X-Nginx-Manager-Revision "')[1].split('"')[0]
        with (
            patch.object(host, 'command', return_value=(0, 'X-Nginx-Manager-Revision: ' + revision)) as command,
            patch.object(host.time, 'sleep'),
        ):
            host.route_check(candidate)
        arguments = command.call_args.args[0]
        self.assertIn('site.example.test:443:127.0.0.1', arguments)
        self.assertIn('https://site.example.test:443/', arguments)

    def test_bootstrap_recovers_only_the_missing_include_from_a_verified_copy(self):
        site = 'example.test'
        release = 'a' * 40
        contents = '# URL Blocklist managed site example.test\n# URL Blocklist revision 19\n'
        policy = {'urlBlocklistBootstrap': site, 'config': True, 'existingConfig': True,
                  'probes': [{'url': 'https://example.test/health', 'resolve': 'example.test:443:127.0.0.1'}]}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / ('ismd5-url-blocklist-' + site + '.conf')
            item = {'state': 'active', 'capabilities': {'write': True}}
            def fixture_open(name, *args):
                if name == '/tmp/quangit-deploy.lock':
                    name = root / 'deploy.lock'
                return open(name, *args)
            with (
                patch.object(host, 'open', create=True, side_effect=fixture_open),
                patch.object(host, 'trusted', side_effect=lambda path, **_: Path(path)),
                patch.object(host.os, 'geteuid', return_value=0),
                patch.object(host, 'release_sha', return_value=release),
                patch.object(host, 'policy', return_value=policy),
                patch.object(host, 'state', return_value=root),
                patch.object(host, 'blocklist_config_path', return_value=target),
                patch.object(host, 'instance', return_value=item),
                patch.object(host, 'blocklist_postflight') as probe,
                patch.object(host, 'worker_ids', return_value={'7'}),
                patch.object(host, 'origin_probes'),
                patch.object(host, 'test_config', return_value={'valid': True}) as syntax,
                patch.object(host, 'command') as run,
                patch.object(host, 'config_postflight') as postflight
            ):
                def boot():
                    return host.dispatch('nginx-blocklist-bootstrap', {'release': release})['status']
                self.assertEqual(boot(), 'unseeded')
                self.assertFalse(target.exists())
                target.write_text(contents)
                self.assertEqual(boot(), 'present')
                probe.assert_called_once_with(contents)
                target.write_text('# Existing operator configuration\n')
                self.assertEqual(boot(), 'present')
                self.assertEqual(target.read_text(), '# Existing operator configuration\n')
                run.assert_not_called()
                target.unlink()
                self.assertEqual(boot(), 'restored')
                self.assertEqual(target.read_text(), contents)
                run.assert_called_once_with(['systemctl', 'reload', 'nginx'])
                postflight.assert_called_once_with(item, contents, True, {'7'})
                target.unlink()
                retained = host.blocklist_copy_path(site)
                copy = json.loads(retained.read_text())
                host.save(retained, {**copy, 'digest': 'bad'})
                with self.assertRaisesRegex(ValueError, 'invalid_blocklist_bootstrap_copy'):
                    boot()
                self.assertFalse(target.exists())
                host.save(retained, copy)
                syntax.return_value = {'valid': False}
                with self.assertRaisesRegex(ValueError, 'configuration_test_failed'):
                    boot()
                self.assertFalse(target.exists())
                policy['urlBlocklistBootstrap'] = False
                self.assertEqual(boot(), 'disabled')
                self.assertFalse(target.exists())

    def test_redaction_preserves_structure_and_removes_control_codes(self):
        text = '\x1b[31mGET /hello?token=private&x=secret HTTP/1.1\x00\nauthorization=Bearer private\nhttps://a:secret@host/'
        cleaned = host.clean(text)
        self.assertNotIn('private', cleaned)
        self.assertNotIn('secret', cleaned)
        self.assertNotIn('\x1b', cleaned)
        self.assertNotIn('\x00', cleaned)
        self.assertIn('/hello?token=[redacted]&x=[redacted]', cleaned)

    def test_command_deadline_and_output_budget(self):
        with self.assertRaisesRegex(ValueError, 'command_timeout'):
            host.command(['/usr/bin/python3', '-c', 'import time;time.sleep(3)'], timeout=0.05)
        with self.assertRaisesRegex(ValueError, 'command_output_limit'):
            host.command(['/usr/bin/python3', '-c', 'print("x"*5000)'], limit=100)

    def test_command_arguments_are_never_shell(self):
        _, output = host.command(['/usr/bin/printf', '%s', '$(touch /tmp/nginx-test-injection);`id`'])
        self.assertEqual(output, '$(touch /tmp/nginx-test-injection);`id`')

    def test_fixed_os_release_can_use_vendor_symlink(self):
        with patch.object(host, 'trusted', side_effect=lambda path: path) as check:
            self.assertIn('ID', host.os_info())
            self.assertFalse(Path(check.call_args.args[0]).is_symlink())

    def test_log_cursor_rotation_truncation_and_symlink(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'access.log'
            path.write_text('first\nsecond\n')
            item = {'id': 'system'}
            source = {'id': 'a'*24, '_path': str(path)}
            with patch.object(host, 'sources', return_value=[source]):
                result = host.logs(item, {'source': source['id']})
                self.assertEqual(result['lines'], ['first', 'second'])
                self.assertEqual(host.logs(item, {'source': source['id'], 'cursor': result['cursor']})['lines'], [])
                with path.open('a') as f:
                    f.write('third?password=private\n')
                newer = host.logs(item, {'source': source['id'], 'cursor': result['cursor']})
                self.assertEqual(newer['lines'], ['third?password=[redacted]'])
                path.rename(Path(directory) / 'old.log')
                path.write_text('rotated\n')
                rotated = host.logs(item, {'source': source['id'], 'cursor': newer['cursor']})
                self.assertTrue(rotated['gap'])
                self.assertEqual(rotated['lines'], ['rotated'])
                path.write_text('x\n')
                self.assertTrue(host.logs(item, {'source': source['id'], 'cursor': rotated['cursor']})['gap'])
                path.unlink()
                path.symlink_to('/etc/passwd')
                with self.assertRaises(OSError):
                    host.logs(item, {'source': source['id']})

    def test_log_line_cap_invalid_cursor_and_literal_search(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'log'
            path.write_text('entry\n'*600)
            with patch.object(host, 'sources', return_value=[{'id': 'b'*24, '_path': str(path)}]):
                result = host.logs({}, {'source': 'b'*24})
                self.assertEqual(len(result['lines']), 500)
                self.assertEqual(result['dropped'], 100)
                self.assertEqual(host.logs({}, {'source': 'b'*24, 'query': '.*'})['lines'], [])
                with self.assertRaisesRegex(ValueError, 'invalid_cursor'):
                    host.logs({}, {'source': 'b'*24, 'cursor': {'offset': -1}})
                with self.assertRaisesRegex(ValueError, 'log_not_found'):
                    host.logs({}, {'source': '../../etc/passwd'})

    def test_long_and_partial_lines_are_bounded(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'log'
            path.write_text('x'*70000 + '\n')
            with patch.object(host, 'sources', return_value=[{'id': 'b'*24, '_path': str(path)}]):
                # Explicit cursor reads the beginning and does not allocate the full file.
                s = path.stat()
                result = host.logs({}, {'source': 'b'*24, 'cursor': {'file': str(s.st_dev)+':'+str(s.st_ino), 'offset': 0}})
                self.assertTrue(result['truncated'])
                self.assertLessEqual(len(result['lines'][0]), 16384)

    def test_schema_cannot_inject_nginx_directives_or_paths(self):
        policy = {'upstreams': {'app': 'http://127.0.0.1:3000'}, 'listenPorts': [8089]}
        valid = {'key': 'hello', 'domain': 'example.invalid', 'upstream': 'app', 'port': 8089, 'timeout': 30, 'maxBodyMiB': 8}
        with patch.object(host, 'policy', return_value=policy):
            path, text = host.validate_site(valid)
            self.assertEqual(path, Path('/etc/nginx/conf.d/ismd5-managed-hello.conf'))
            self.assertTrue(text.startswith(host.MARKER))
            self.assertEqual(text.count(host.NOTIFYVN_PASS), 1)
            for key, value in [('key', '../escape'), ('domain', 'x;load_module /tmp/a;'), ('upstream', 'http://evil'), ('port', 80), ('timeout', True)]:
                with self.subTest(key=key), self.assertRaises(ValueError):
                    host.validate_site({**valid, key: value})

    def test_receipts_do_not_disclose_raw_backups(self):
        receipt = host.public_receipt({'id': 'a'*32, 'status': 'success', 'backup': {'previous': 'private'},
                                      'fingerprint': 'private', 'params': {'password': 'private'}, 'detail': {'candidate': 'public'}})
        self.assertNotIn('private', json.dumps(receipt))
        self.assertTrue(receipt['backupAvailable'])

    def test_preview_is_bound_to_actor_release_instance_and_expiry(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(host, 'state', return_value=Path(directory)), patch.object(host, 'instance', return_value={
            'id': 'system', 'capabilities': {'service': True}, 'test': {'valid': True}}), patch.object(host, 'identity', return_value='identity'), patch.object(host, 'release_sha', return_value='b'*40), patch.object(host, 'fingerprint', return_value='revision'):
            plan = host.preview({'actor': 'a'*24, 'release': 'b'*40, 'instance': 'system', 'action': 'reload'})
            self.assertEqual(plan['actor'], 'a'*24)
            self.assertGreater(plan['expiresAt'], plan['createdAt'])
            self.assertEqual(host.receipt(plan['id'])['fingerprint'], 'revision')
            with self.assertRaisesRegex(ValueError, 'maintenance_confirmation_required'):
                host.preview({'actor': 'a'*24, 'release': 'b'*40, 'instance': 'system', 'action': 'stop'})
            with self.assertRaises(ValueError):
                host.preview({'actor': 'root', 'release': 'main', 'instance': 'system', 'action': 'exec'})

    def test_uninstalled_helper_cannot_admit_worker(self):
        with self.assertRaises((ValueError, FileNotFoundError)):
            host.execute({'id': 'a'*32})


    def test_terminal_error_and_capacity_are_private_protocol(self):
        result=host.public_receipt({'status':'rolled_back','error':'probe_failed','capacity':{'owner':'private'}})
        self.assertEqual(result['operationError'],'probe_failed')
        self.assertNotIn('error',result)
        self.assertNotIn('private',json.dumps(result))

    def test_structured_filters_and_canonical_ip(self):
        record=host.parsed_log('127.0.0.1 - - [12/Nov/2026:12:00:00 +0000] "GET / HTTP/1.1" 502 0 "-" "-"')
        self.assertEqual(record['status'],502)
        self.assertTrue(host.log_matches(record,{'status':'5xx','ip':'127.0.0.1','since':record['at']-1}))
        self.assertFalse(host.log_matches(record,{'status':'200'}))
        value=host.parsed_log('{"status":200,"remote_addr":"2001:0db8::1","time_iso8601":"2026-11-12T12:00:00Z"}')
        self.assertEqual(value['ip'],'2001:db8::1')
        self.assertEqual(value['at'],record['at'])
        self.assertEqual(host.parsed_log('custom text')['format'],'text')

    def test_json_and_nginx_secrets_redacted(self):
        for text in ['{"token":"private","cookie":"private"}','proxy_set_header Authorization "Bearer private";','set $api_secret private;']:
            self.assertNotIn('private',host.clean(text))

    def test_journal_empty_cursor_and_time_filter(self):
        with patch.object(host,'command',return_value=(0,'')):
            self.assertIsNone(host.journal_logs({})['cursor'])
        rows='\n'.join(json.dumps({'__CURSOR':'s='+str(i),'__REALTIME_TIMESTAMP':str(i*1000000),'MESSAGE':'entry '+str(i)}) for i in [1,2])
        with patch.object(host,'command',return_value=(0,rows)):
            result=host.journal_logs({'since':1.5})
            self.assertEqual(result['lines'],['entry 2'])
            self.assertEqual(result['cursor'],{'journal':'s=2'})

    def test_runtime_mask_cleanup_preserves_unrelated_override(self):
        plan={'runtimeMaskOwned':True}
        with patch.object(Path,'is_symlink',return_value=True),patch.object(host.os,'readlink',return_value='/dev/null'),patch.object(host,'command') as command:
            host.package_unmask(plan)
            command.assert_called_once_with(['systemctl','unmask','--runtime','nginx.service'])
            self.assertFalse(plan['runtimeMaskOwned'])
        with patch.object(Path,'is_symlink',return_value=True),patch.object(host.os,'readlink',return_value='/another/unit'),self.assertRaisesRegex(ValueError,'runtime_unit_override_changed'):
            host.package_unmask({'runtimeMaskOwned':True})

    def test_capacity_release_fixed_php_protocol(self):
        plan={'id':'a'*32,'capacity':{'id':'a'*32,'owner':'b'*32}}
        with patch.object(host,'trusted'),patch.object(host,'command') as command:
            host.release_capacity(plan)
            args=command.call_args.args[0]
            self.assertEqual(args[:2],['/usr/bin/php','-r'])
            self.assertIn('aoCapacityRelease',args[2])
        with self.assertRaisesRegex(ValueError,'invalid_capacity_lease'):
            host.release_capacity({'id':'a'*32,'capacity':{'id':'c'*32,'owner':'b'*32}})


    def test_oauth_and_proxy_credential_names_are_redacted(self):
        for name in ['access_token','refresh_token','id_token','client_secret','private_key','session_id','credentials']:
            with self.subTest(name=name):
                self.assertNotIn('fixture-private',host.clean(json.dumps({name:'fixture-private'})))
        for directive in ['proxy_set_header X-API-Key fixture-private;', 'fastcgi_param ACCESS_TOKEN fixture-private;', 'set $client_secret fixture-private;']:
            self.assertNotIn('fixture-private',host.clean(directive))
        self.assertEqual(host.clean('proxy_set_header Host $host;'),'proxy_set_header Host $host;')


    def test_existing_file_revision_id_and_permission_boundaries(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'nginx.conf';path.write_text('worker_processes auto;\n')
            row={'id':'a'*24,'path':str(path),'writable':True}
            value={'file':'a'*24,'revision':host.digest(path.read_text()),'content':'worker_processes 2;\n'}
            with patch.object(host,'config_files',return_value=[row]),patch.object(host,'trusted',side_effect=lambda x:Path(x)):
                result=host.existing_config({'kind':'system'},value)
                self.assertTrue(result['existingConfig'])
                self.assertEqual(result['previous'],path.read_text())
                for change,error in [({'file':'b'*24},'configuration_not_owned'),({'revision':'b'*64},'preview_stale'),
                    ({'content':'x\x00'},'invalid_configuration'),({'path':'/etc/passwd'},'invalid_configuration')]:
                    with self.subTest(change=change),self.assertRaisesRegex(ValueError,error):
                        host.existing_config({'kind':'system'},{**value,**change})
                row['writable']=False
                with self.assertRaisesRegex(ValueError,'configuration_not_owned'):
                    host.existing_config({'kind':'system'},value)

    def test_redacted_configuration_cannot_be_roundtripped(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'nginx.conf';path.write_text('proxy_set_header Authorization "Bearer private";\n')
            row={'id':'a'*24,'path':str(path),'writable':True}
            with patch.object(host,'config_files',return_value=[row]),patch.object(host,'trusted',side_effect=lambda x:Path(x)):
                with self.assertRaisesRegex(ValueError,'redacted_configuration'):
                    host.existing_config({}, {'file':'a'*24,'revision':host.digest(path.read_text()),'content':host.clean(path.read_text())})

    def test_existing_target_requires_policy_and_cannot_escape_root(self):
        item={'kind':'system'}
        with patch.object(host,'policy',return_value={'existingConfig':True}),patch.object(host,'trusted'):
            for path in ['/etc/passwd','/etc/nginx/../passwd','/tmp/nginx.conf']:
                with self.assertRaisesRegex(ValueError,'configuration_not_owned'):
                    host.config_target({'path':path,'existingConfig':True},item)
        with patch.object(host,'policy',return_value={}):
            with self.assertRaisesRegex(ValueError,'config_not_enabled'):
                host.config_target({'path':'/etc/nginx/nginx.conf','existingConfig':True},item)

    def test_atomic_config_write_preserves_private_permissions(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(host,'trusted'):
            path=Path(directory)/'nginx.conf';path.write_text('before');path.chmod(0o600)
            old=path.stat()
            host.write_config(path,'after')
            self.assertEqual(path.read_text(),'after')
            self.assertEqual(path.stat().st_mode & 0o777,0o600)
            self.assertEqual((path.stat().st_uid,path.stat().st_gid),(old.st_uid,old.st_gid))

    def test_raw_postflight_requires_new_workers_and_checks_origin_three_times(self):
        probe={'url':'https://example.invalid/api/system/health','resolve':'example.invalid:443:127.0.0.1'}
        def command(args,**kwargs):
            return (0,'active') if args[0]=='systemctl' else (0,'200')
        with patch.object(host,'policy',return_value={'probes':[probe]}),patch.object(host,'worker_ids',return_value={'new'}),patch.object(host,'command',side_effect=command) as run,patch.object(host.time,'sleep'):
            host.config_postflight({},'',True,{'old'})
            calls=[x.args[0] for x in run.call_args_list if x.args[0][0]=='curl']
            self.assertEqual(len(calls),3)
            self.assertTrue(all('--resolve' in c and '--insecure' not in c for c in calls))
        with patch.object(host,'worker_ids',return_value={'new'}),patch.object(host,'command',side_effect=command),patch.object(host,'policy',return_value={}):
            with self.assertRaisesRegex(ValueError,'configuration_probe_required'):
                host.config_postflight({},'',True,{'old'})


    def test_origin_postflight_waits_for_old_worker_to_drain(self):
        calls = [0]
        def command(args, **kwargs):
            if args[0] == 'systemctl':
                return 0, 'active'
            calls[0] += 1
            return (22, '503') if calls[0] == 1 else (0, '200')
        with patch.object(host, 'worker_ids', return_value={'new'}), patch.object(host, 'policy', return_value={'probes':['http://127.0.0.1:80/']}), patch.object(host, 'command', side_effect=command), patch.object(host.time, 'sleep'):
            host.config_postflight({}, '', True, {'old'})
            self.assertEqual(calls[0], 4)


    def test_system_unit_identity_does_not_treat_legacy_panel_directory_as_a_manager(self):
        for unit,expected in [
            ('{ path=/usr/sbin/nginx ; argv[]=/usr/sbin/nginx -g daemon on; }', True),
            ('{ path=/www/server/nginx/sbin/nginx ; }', False),
            ('{ path=/tmp/fake/usr/sbin/nginx ; }', False),
            ('', False)]:
            with self.subTest(unit=unit),patch.object(host,'command',return_value=(0,unit)):
                self.assertEqual(host.system_service(),expected)

    def test_adopted_roots_require_explicit_trusted_scoped_directories(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)/'vhosts';root.mkdir()
            with patch.object(host,'policy',return_value={'configRoots':[str(root)]}),patch.object(host,'trusted'):
                self.assertIn(root,host.config_roots({'kind':'system'}))
                target=root/'site.conf';target.write_text('server {}')
            for raw in ['/', '/etc', 'relative', str(root/'../vhosts')]:
                with patch.object(host,'policy',return_value={'configRoots':[raw]}),self.assertRaisesRegex(ValueError,'invalid_config_roots'):
                    host.config_roots({'kind':'system'})
            with patch.object(host,'policy',return_value={'configRoots':[str(root)],'existingConfig':True}),patch.object(host,'trusted'):
                self.assertEqual(host.config_target({'path':str(root/'site.conf'),'existingConfig':True},{'kind':'system'}),root/'site.conf')


    def test_deployment_provisions_private_policy_once_and_preserves_explicit_restrictions(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(host,'POLICY',Path(directory)/'policy.json'), \
                patch.object(host,'INSTALLED',Path(host.__file__).resolve()), patch.object(host.os,'geteuid',return_value=0), \
                patch.object(host,'trusted',side_effect=lambda path,**kwargs:Path(path)), patch.object(host,'release_sha',return_value='a'*40), \
                patch.object(host,'os_info',return_value={'ID':'ubuntu','VERSION_ID':'24.04'}), \
                patch.object(host,'system_service',return_value=True), patch.object(host,'command',return_value=(0,'')) as calls, \
                patch.object(host,'provision_roots',side_effect=lambda dump,roots:roots), \
                patch.object(host,'provision_probes',return_value=['http://127.0.0.1:80/']), \
                patch.object(host,'provision_recovery',side_effect=lambda existing,osid:existing):
            first=host.provision()
            self.assertEqual(first['status'],'provisioned')
            self.assertTrue(first['changed'])
            cfg=json.loads(host.POLICY.read_text())
            self.assertTrue(all(cfg[k] for k in ['service','config','existingConfig','packages']))
            self.assertEqual(host.POLICY.stat().st_mode & 0o777,0o600)
            stamp=host.POLICY.stat().st_mtime_ns
            raw=host.POLICY.read_bytes()
            self.assertFalse(host.provision()['changed'])
            self.assertEqual(host.POLICY.read_bytes(),raw)
            self.assertEqual(host.POLICY.stat().st_mtime_ns,stamp)
            cfg.update(service=False,packages=False,probes=['http://127.0.0.1:8080/'])
            host.POLICY.write_text(json.dumps(cfg))
            host.provision()
            actual=json.loads(host.POLICY.read_text())
            self.assertFalse(actual['service'])
            self.assertFalse(actual['packages'])
            self.assertEqual(actual['probes'],cfg['probes'])
            for call in calls.call_args_list:
                self.assertNotIn(call.args[0][0],['apt-get','dnf'])
                self.assertFalse(call.args[0][:2] in [['systemctl','start'],['systemctl','restart'],['systemctl','reload']])
            cfg['autoProvision']=False
            host.POLICY.write_text(json.dumps(cfg))
            self.assertEqual(host.provision()['status'],'disabled')

    def test_provision_rejects_nonroot_bad_policy_and_unsupported_os(self):
        with patch.object(host.os,'geteuid',return_value=1000),self.assertRaisesRegex(ValueError,'provision_requires_root'):
            host.provision()
        with tempfile.TemporaryDirectory() as directory, patch.object(host,'POLICY',Path(directory)/'policy.json'), \
                patch.object(host,'INSTALLED',Path(host.__file__).resolve()),patch.object(host.os,'geteuid',return_value=0), \
                patch.object(host,'trusted',side_effect=lambda path,**kwargs:Path(path)),patch.object(host,'release_sha',return_value='a'*40):
            host.POLICY.write_text('[]')
            with self.assertRaisesRegex(ValueError,'invalid_provision_policy'):
                host.provision()
            self.assertEqual(host.POLICY.read_text(),'[]')
            host.POLICY.unlink()
            with patch.object(host,'os_info',return_value={'ID':'unknown','VERSION_ID':'0'}):
                self.assertEqual(host.provision()['status'],'unsupported')
                self.assertFalse(host.POLICY.exists())

    def test_provision_adopts_only_discovered_trusted_scoped_directories(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)/'vhosts';root.mkdir()
            path=root/'site.conf';path.write_text('# current nginx include\n')
            dump='# configuration file '+str(path)+':\n# configuration file /etc/nginx/nginx.conf:\n'
            with patch.object(host,'trusted'):
                self.assertEqual(host.provision_roots(dump,[]),[str(root)])
                self.assertEqual(host.provision_roots(dump,[str(root)]),[str(root)])
            with patch.object(host,'trusted',side_effect=ValueError('untrusted_path')):
                self.assertEqual(host.provision_roots(dump,[]),[])

    def test_provision_selects_three_pinned_origin_checks_without_disabling_tls(self):
        dump='server_name ismd5.invalid;\n'
        with patch.object(host,'command',return_value=(0,'200')) as run:
            probes=host.provision_probes(dump)
            self.assertEqual(len(probes),3)
            self.assertTrue(all(p['resolve']=='ismd5.invalid:443:127.0.0.1' for p in probes))
            self.assertTrue(all('--insecure' not in c.args[0] and '--resolve' in c.args[0] for c in run.call_args_list))
        with patch.object(host,'command',return_value=(22,'503')):
            self.assertEqual(host.provision_probes(dump),['http://127.0.0.1:80/'])

    def test_provision_command_is_not_available_in_browser_host_protocol(self):
        with patch.object(host,'instance',return_value={}):
            with self.assertRaisesRegex(ValueError,'action_not_allowed'):
                host.dispatch('nginx-provision',{})


    def test_syntax_validation_refuses_live_mount_namespace_before_mounting(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(host,'STATE',Path(directory)),patch.object(host.os,'geteuid',return_value=0),patch.object(host,'trusted'),patch.object(host,'command') as command:
            child=Path(directory)/'.validate-fixture';child.mkdir()
            request=child/'request.json';request.write_text(json.dumps({'namespace':os.readlink('/proc/self/ns/mnt')}))
            with self.assertRaisesRegex(ValueError,'validation_namespace_required'):
                host.validate_namespace(str(request))
            command.assert_not_called()


    def test_error_log_filters_use_host_time_and_canonical_client_ip(self):
        record = host.parsed_log('2026/11/14 09:59:35 [crit] 1#1: *2 open() failed (13: Permission denied), client: 2001:0db8::1, server: _, request: "POST /api/admin/code-editor/save HTTP/1.1"')
        self.assertEqual(record['format'], 'error')
        self.assertEqual(record['severity'], 'crit')
        self.assertEqual(record['ip'], '2001:db8::1')
        self.assertIsNotNone(record['at'])
        self.assertTrue(host.log_matches(record, {'ip': '2001:db8::1', 'since': record['at'] - 1}))
        self.assertFalse(host.log_matches(record, {'since': record['at'] + 1}))

    def test_package_information_only_reads_repository_cache_and_compares_versions(self):
        def command(args, **kwargs):
            if args[0] == 'dpkg-query': return 0, 'installed 1.24.0-1'
            if args[0] == 'apt-cache': return 0, 'Installed: 1.24.0-1\nCandidate: 1.24.0-2'
            if args[0] == 'dpkg': return 0, ''
            self.fail('unexpected mutation or network command: ' + str(args))
        with patch.object(host, 'os_info', return_value={'ID':'ubuntu'}), patch.object(host, 'command', side_effect=command):
            info = host.package_info({'kind':'system'})
            self.assertEqual(info['candidate'], '1.24.0-2')
            self.assertTrue(info['updateAvailable'])
        with patch.object(host, 'os_info', return_value={'ID':'ubuntu'}), patch.object(host, 'command', return_value=(1,'')):
            self.assertIsNone(host.package_info({'kind':'system'})['updateAvailable'])

if __name__ == '__main__':
    unittest.main()
