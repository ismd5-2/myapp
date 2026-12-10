"""All Phase-5 acceptance tests run against fixtures; no Docker or real VPS."""

import importlib.util
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import stat
import sys
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

MODULE = Path(__file__).resolve().parents[1] / "lab_acceptance.py"
sys.path.insert(0, str(MODULE.parent))
import deploy_engine

spec = importlib.util.spec_from_file_location("qit_lab_acceptance", MODULE)
lab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lab)
SHA = "a" * 40
DIGESTS = {
    "app": f'ghcr.io/example/qit@sha256:{"a"*64}',
    "mongodb": f'docker.io/library/mongo@sha256:{"b"*64}',
    "redis": f'docker.io/library/redis@sha256:{"c"*64}',
}
SERVICES = ("app", "mongodb", "redis", "mongo-init")
IDS = {x: str(i) * 64 for i, x in enumerate(SERVICES, start=1)}


class TestStandaloneLabAcceptance(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='quangit-lab-')
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.host = self.base / 'host'
        self.root = self.host / 'srv/quangit-standalone'
        self.root.mkdir(parents=True, mode=0o700)
        self.marker = self.host / 'etc/quangit/standalone-lab.marker'
        self._write(self.marker, lab.MARKER_TEXT)
        self._write(self.root / 'owner.json', json.dumps({'owner': 'quangit-standalone-installer',
                    'project':lab.PROJECT, 'installId':'1'*32,'commit':SHA}))
        self._write(self.root / 'state.json', json.dumps({'owner': 'quangit-standalone-installer',
                    'project':lab.PROJECT,'installId':'1'*32,'commit':SHA,
                    'domain':'app.example.com','state':'ready-local','step':'health',
                    'appBinding':'127.0.0.1:39080','ingress':'pending-manual-review',
                    'volumeDeletionAllowed':False}))
        self.plan = {'release': {'commit': SHA,'imageDigests': DIGESTS},
                     'appBinding':'127.0.0.1:39080','domain':'app.example.com',
                     'host': {'aaPanel':False},'isolated':{'fleetWorkerEnabled':False}}
        self.compose = {'name':lab.PROJECT,
                        'services': {
                            'app':{'image':DIGESTS['app'],'ports':['127.0.0.1:39080:3000']},
                            'mongodb':{'image':DIGESTS['mongodb'],'command':'read /run/secrets/mongo-keyfile'},
                            'mongo-init':{'image':DIGESTS['mongodb']},
                            'redis':{'image':DIGESTS['redis'],'command':'read /run/secrets/redis-acl'}},
                        'networks':{'backend':{'internal':True}}}
        self._save_plan()
        self._write(self.root/'secrets/app.env', 'NODE_ENV=production\nAPP_URL=https://app.example.com\nVPS_FLEET_PRIMARY=false\nJWT_SECRET=fixture-test-only\n')
        for rel in lab.MANAGED_FILES:
            if not (self.root/rel).exists():
                self._write(self.root/rel, 'fixture')
        self.env_patch=patch.dict('os.environ', {'QUANGIT_INSTALLER_TESTING':'1',
                                               'QUANGIT_INSTALLER_TEST_ROOT':str(self.host)})
        self.env_patch.start(); self.addCleanup(self.env_patch.stop)
        self.paths_patch=patch.object(lab,'paths',return_value=(self.root,self.marker,True))
        self.paths_patch.start(); self.addCleanup(self.paths_patch.stop)
        self.ready_patch=patch.object(lab,'local_ready',return_value=None)
        self.ready_mock=self.ready_patch.start(); self.addCleanup(self.ready_patch.stop)
        self.docker_patch=patch.object(lab,'docker',side_effect=self.fake_docker)
        self.docker_mock=self.docker_patch.start(); self.addCleanup(self.docker_patch.stop)
        self.args=SimpleNamespace(domain='app.example.com',commit=SHA,nginx_site=None,check_https=False,json=True)
        self.behavior={}

    def _write(self,path,content):
        path.parent.mkdir(parents=True,exist_ok=True)
        cur=path.parent
        while cur.is_relative_to(self.root) and cur != self.root:
            cur.chmod(0o700)
            cur=cur.parent
        path.write_text(content)
        path.chmod(0o600)

    def _save_plan(self):
        self._write(self.root/'plan.json',json.dumps(self.plan))
        self._write(self.root/'compose.json',json.dumps(self.compose))

    def fake_docker(self, root, fixture, args, timeout=45):
        if args[:2] == ['compose', '-p']:
            if args[5:7] == ['ps','-a']:
                values=[]
                for name in SERVICES:
                    values.append({'ID':IDS[name], 'Project': lab.PROJECT,'Service':name,
                                   'State':'exited' if name=='mongo-init' else 'running',
                                   'Health':'healthy' if name!='mongo-init' else '',
                                   'ExitCode':0})
                if self.behavior.get('unhealthy'):
                    values[0]['Health']='starting'
                if self.behavior.get('duplicate_service'):
                    values[1]['Service']='app'
                return '\n'.join(json.dumps(x) for x in values)
            if 'exec' in args:
                if 'mongodb' in args:
                    if self.behavior.get('mongo_bad'): return 'not-ready'
                    return 'QIT_MONGO_READY_OK'
                if 'redis' in args:
                    if self.behavior.get('redis_bad'): return 'NOAUTH'
                    return 'PONG'
        if args[0]=='inspect':
            name = next((name for name in SERVICES if args[1]==IDS[name]),None)
            if not name: raise lab.LabError('Unknown fixture container')
            labels={'com.docker.compose.project': lab.PROJECT,
                    'com.docker.compose.service': name}
            if self.behavior.get('foreign_labels') and name=='app':
                labels['com.docker.compose.project']='another-project'
            return json.dumps(labels)
        if args[:2]==['image','inspect']:
            if self.behavior.get('digest_bad'):
                return '[]'
            return json.dumps([args[2]])
        raise lab.LabError('Unexpected fixture probe')

    def run_check(self): return lab.check(self.args)

    def test_success_never_claims_production_certification(self):
        report=self.run_check()
        self.assertEqual(report['status'],'pass')
        self.assertFalse(report['productionCertified'])
        self.assertFalse(report['hostServicesChanged'])
        self.assertIn('backup-restore-drill',report['pending'])
        self.assertIn('public-https',report['pending'])
        self.assertEqual(len(report['checks']),4)

    def test_checks_are_read_only(self):
        before={x.relative_to(self.root):x.read_bytes() for x in self.root.rglob('*') if x.is_file()}
        self.run_check()
        after={x.relative_to(self.root):x.read_bytes() for x in self.root.rglob('*') if x.is_file()}
        self.assertEqual(before,after)
        for call in self.docker_mock.call_args_list:
            args = call.args[2]
            command = tuple(args[:2])
            if args[0] == 'compose':
                command = ('compose', args[5])
            elif args[0] == 'inspect':
                command = ('inspect',)
            self.assertIn(command, {('compose', 'ps'), ('compose', 'exec'), ('inspect',), ('image', 'inspect')})

    def test_lab_marker_required(self):
        self.marker.unlink()
        with self.assertRaisesRegex(lab.LabError,'marker'):
            self.run_check()

    def test_world_readable_marker_blocked(self):
        self.marker.chmod(0o644)
        with self.assertRaisesRegex(lab.LabError,'marker'):
            self.run_check()

    def test_install_dir_must_be_private(self):
        self.root.chmod(0o755)
        with self.assertRaisesRegex(lab.LabError,'private'):
            self.run_check()

    def test_world_readable_secrets_directory_is_blocked(self):
        (self.root/'secrets').chmod(0o755)
        with self.assertRaisesRegex(lab.LabError,'nonprivate directory'):
            self.run_check()

    def test_unexpected_file_blocked(self):
        self._write(self.root/'other.conf','malicious')
        with self.assertRaisesRegex(lab.LabError,'inventory'):
            self.run_check()

    def test_symlink_under_install_blocked(self):
        (self.root/'secrets/redis-password').unlink()
        (self.root/'secrets/redis-password').symlink_to('/etc/passwd')
        with self.assertRaisesRegex(lab.LabError,'symlink'):
            self.run_check()

    def test_commit_must_match_journal_and_plan(self):
        self.args.commit='f'*40
        with self.assertRaisesRegex(lab.LabError,'commit/domain'):
            self.run_check()

    def test_failed_install_cannot_be_certified(self):
        state=json.loads((self.root/'state.json').read_text());state['state']='failed'
        self._write(self.root/'state.json',json.dumps(state))
        with self.assertRaisesRegex(lab.LabError,'readiness'):
            self.run_check()

    def test_database_port_exposure_is_blocked(self):
        self.compose['services']['redis']['ports']=['0.0.0.0:6379:6379'];self._save_plan()
        with self.assertRaisesRegex(lab.LabError,'host ports'):
            self.run_check()

    def test_unsafe_fleet_policy_is_blocked(self):
        self._write(self.root/'secrets/app.env','APP_URL=https://app.example.com\nVPS_FLEET_PRIMARY=true\n')
        with self.assertRaisesRegex(lab.LabError,'Fleet'):
            self.run_check()

    def test_unhealthy_docker_service_is_blocked(self):
        self.behavior['unhealthy']=True
        report=self.run_check()
        self.assertEqual(report['status'],'blocked')
        self.assertIn('healthy',str(report['checks']))

    def test_foreign_container_label_is_blocked(self):
        self.behavior['foreign_labels']=True
        report=self.run_check()
        self.assertEqual(report['status'],'blocked')
        self.assertIn('ownership',str(report['checks']))

    def test_duplicate_service_identity_is_blocked(self):
        self.behavior['duplicate_service']=True
        report=self.run_check()
        self.assertEqual(report['status'],'blocked')

    def test_mutable_or_changed_image_digest_is_blocked(self):
        self.behavior['digest_bad']=True
        report=self.run_check()
        self.assertEqual(report['status'],'blocked')
        self.assertIn('digest',str(report['checks']))

    def test_actual_docker_hub_familiar_repository_digests_are_accepted(self):
        observed = {
            DIGESTS["app"]: [DIGESTS["app"]],
            DIGESTS["mongodb"]: ["mongo@sha256:" + "b" * 64],
            DIGESTS["redis"]: ["redis@sha256:" + "c" * 64],
        }
        with patch.object(
            lab, "docker", side_effect=lambda root, fixture, args: json.dumps(observed[args[2]])
        ):
            lab.image_digests(self.root, True, DIGESTS)

    def test_equivalent_official_repository_names_keep_the_digest(self):
        for name in ("mongo", "redis"):
            for prefix in ("", "library/", "docker.io/", "docker.io/library/", "index.docker.io/library/"):
                with self.subTest(name=name, prefix=prefix):
                    self.assertEqual(
                        lab.canonical_repo_digest(prefix + name + "@sha256:" + "b" * 64),
                        "docker.io/library/" + name + "@sha256:" + "b" * 64,
                    )

    def test_alias_handling_rejects_other_registries_repositories_and_digests(self):
        for value in (
            "evil.example/library/mongo@sha256:" + "b" * 64,
            "docker.io/another/mongo@sha256:" + "b" * 64,
            "mongo@sha256:" + "d" * 64,
            "redis@sha256:" + "b" * 64,
            "mongo:latest",
            "mongo:7@sha256:" + "b" * 64,
            None,
            {"name": "mongo"},
        ):
            with self.subTest(value=value), patch.object(lab, "docker", return_value=json.dumps([value])):
                with self.assertRaises(lab.LabError):
                    lab.image_digests(self.root, True, {"mongodb": DIGESTS["mongodb"]})

    def test_private_app_registry_digest_is_not_normalized_to_docker_hub(self):
        value = "ghcr.io/isbase64/quangit-standalone@sha256:" + "a" * 64
        self.assertEqual(lab.canonical_repo_digest(value), value)
        with patch.object(lab, "docker", return_value=json.dumps(["quangit-standalone@sha256:" + "a" * 64])):
            with self.assertRaises(lab.LabError):
                lab.image_digests(self.root, True, {"app": value})

    def test_mongo_authentication_is_required(self):
        self.behavior["mongo_bad"] = True
        report = self.run_check()
        self.assertEqual(report["status"], "blocked")
        self.assertIn("MongoDB", str(report["checks"]))

    def test_actual_generated_compose_command_arrays_pass_static_authentication_checks(self):
        self.compose = deploy_engine.build_compose(self.plan)
        self._save_plan()
        self.assertEqual(self.run_check()["status"], "pass")

    def test_missing_malformed_or_wrong_secret_commands_remain_blocked(self):
        for service in ("mongodb", "redis"):
            original = self.compose["services"][service]["command"]
            for command in (
                None,
                [],
                [None],
                {},
                ["echo /run/secrets/unrelated"],
                [
                    "echo /run/secrets/"
                    + ("mongo-keyfile-extra" if service == "mongodb" else "redis-acl-extra")
                ],
            ):
                with self.subTest(service=service, command=command):
                    self.compose["services"][service]["command"] = command
                    self._save_plan()
                    with self.assertRaisesRegex(lab.LabError, "authentication configuration"):
                        self.run_check()
            self.compose["services"][service]["command"] = original

    def test_redis_authentication_is_required(self):
        self.behavior["redis_bad"] = True
        report=self.run_check()
        self.assertEqual(report['status'],'blocked')
        self.assertIn('Redis',str(report['checks']))

    def test_loopback_readiness_failure_is_blocked(self):
        self.ready_mock.side_effect=lab.LabError('readiness unreachable')
        report=self.run_check()
        self.assertEqual(report['status'],'blocked')
        self.assertIn('local-readiness',str(report['checks']))

    def test_aapanel_static_site_review(self):
        self.plan['host']['aaPanel']=True;self._save_plan()
        site=self.host/'www/server/panel/vhost/nginx/app.example.com.conf'
        self._write(site,'server {\nserver_name app.example.com;\nproxy_pass http://127.0.0.1:39080;\n}\n')
        self.args.nginx_site=site
        report=self.run_check()
        self.assertEqual(report['status'],'pass')
        self.assertEqual(report['checks'][-1]['name'],'nginx-site-static-review')
        self.assertIn('nginx-effective-config-validation',report['pending'])

    def test_site_outside_aapanel_scope_is_blocked(self):
        self.plan['host']['aaPanel']=True;self._save_plan()
        site=self.host/'etc/nginx/conf.d/app.conf'
        self._write(site,'server_name app.example.com;\nproxy_pass http://127.0.0.1:39080;\n')
        self.args.nginx_site=site
        self.assertEqual(self.run_check()['status'],'blocked')

    def test_wrong_proxy_target_is_blocked(self):
        site=self.host/'etc/nginx/conf.d/app.conf'
        self._write(site,'server_name app.example.com;\nproxy_pass http://127.0.0.1:3000;\n')
        self.args.nginx_site=site
        self.assertEqual(self.run_check()['status'],'blocked')

    def test_https_is_only_probed_on_explicit_flag(self):
        with patch.object(lab,'remote_https') as req:
            self.run_check()
            req.assert_not_called()
            self.args.check_https=True
            report=self.run_check()
            req.assert_called_once_with('app.example.com', SHA)
            self.assertEqual(report['checks'][-1]['name'],'public-https')

    def test_sensitive_values_are_never_in_report(self):
        report=self.run_check()
        data=json.dumps(report)
        self.assertNotIn('JWT_SECRET=',data)
        self.assertNotIn('mongo-root-password',data)
        self.assertNotIn('fixture-test-only',data)


class TestRealLoopbackReadiness(unittest.TestCase):
    def setUp(self):
        class Handler(BaseHTTPRequestHandler):

            def do_GET(self):
                self.server.requests += 1
                self.send_response(self.server.status)
                if self.server.status == 302:
                    self.send_header("Location", "/another-app")
                self.end_headers()
                self.wfile.write(self.server.body)

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.requests = 0
        self.server.status = 200
        self.payload = {
            "ready": True,
            "release": {"releaseSha": SHA},
            "checks": {
                "mongodb": "up",
                "migrations": "compatible",
                "node": "serving",
                "addons": "ready",
                "realtime": "up",
            },
        }
        self.server.body = json.dumps(self.payload).encode()
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.close_server)
        self.url = "http://127.0.0.1:" + str(self.server.server_port) + "/api/system/ready"

    def close_server(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_exact_sha_and_compatible_migrations_pass(self):
        lab.verified_readiness(self.url, SHA, timeout=2)

    def test_http_200_cannot_replace_release_or_migration_checks(self):
        import copy

        values = [b"private-response-not-json", b"{}"]
        for key, value in [("release", {"releaseSha": "b" * 40}), ("ready", False)]:
            payload = copy.deepcopy(self.payload)
            payload[key] = value
            values.append(json.dumps(payload).encode())
        for key, value in [
            ("migrations", "migration_pending"),
            ("mongodb", "down"),
            ("node", "draining"),
            ("addons", "unavailable"),
            ("realtime", "down"),
        ]:
            payload = copy.deepcopy(self.payload)
            payload["checks"][key] = value
            values.append(json.dumps(payload).encode())
        for value in values:
            with self.subTest(body=value):
                self.server.body = value
                with self.assertRaises(lab.LabError) as error:
                    lab.verified_readiness(self.url, SHA, timeout=2)
                self.assertNotIn("private-response-not-json", str(error.exception))

    def test_non_200_is_rejected(self):
        self.server.status = 503
        with self.assertRaises(lab.LabError):
            lab.verified_readiness(self.url, SHA, timeout=2)

    def test_redirect_is_rejected_without_following_another_app(self):
        self.server.status = 302
        with self.assertRaises(lab.LabError):
            lab.verified_readiness(self.url, SHA, timeout=2)
        self.assertEqual(self.server.requests, 1)


if __name__ == "__main__":
    unittest.main()
