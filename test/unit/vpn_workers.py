"""Offline tests for the host, gateway supervisor and tunnel watchdog."""
import asyncio
import json
import os
from pathlib import Path
import signal
import subprocess
import struct
import sys
import unittest
from unittest.mock import AsyncMock, Mock, patch
import uuid

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "standalone-installer"), str(ROOT / "scripts")]
import vpn_host as host
import vpn_supervisor as supervisor
import vpn_gateway as vpn
import vpn_launcher as launcher


def profile():
    return dict(id=str(uuid.uuid4()), generation=str(uuid.uuid4()), token=uuid.uuid4().hex * 2,
                type="wireguard", conf="fixture")


class Host(unittest.TestCase):
    def setUp(self):
        self.rows = [profile() for _ in range(9)]
        self.commands = []
        self.inventory = {}
        self.cid = "a" * 64
        self.legacy = "b" * 64
        self.network = "test_default"
        self.info = {"Name": "/test-vpn-gateway", "Config": {"Labels": {host.OWNER: "test", host.SHARED: "2"}},
                     "Image": "image", "HostConfig": host.limits(9), "State": {"Running": True},
                     "NetworkSettings": {"Networks": {self.network: {}}}}
        current = patch.object(host, "current", return_value=("app", "image", self.network))
        current.start()
        self.addCleanup(current.stop)

    def docker(self, *args, data=None):
        if args[0] == "exec" and args[1] == "app":
            return json.dumps(self.rows)
        if args[0] == "info":
            return getattr(self, "driver", "systemd")
        if args[0] == "ps":
            return "\n".join(self.inventory)
        if args[0] == "inspect":
            return json.dumps(self.inventory[args[1]])
        self.commands.append(args)
        if args[0] == "exec":
            self.assertEqual(json.loads(data), self.rows)
        return self.cid

    def sync(self):
        with patch.object(host, "docker", self.docker):
            host.sync("test")

    def test_single_container_migration_and_cleanup(self):
        p = self.rows[0]
        self.inventory[self.legacy] = [{"Name": "/test-vpn-" + p["id"],
                                       "Config": {"Labels": {host.OWNER: "test", host.GEN: p["generation"]}}}]
        self.sync()
        self.assertEqual([c[0] for c in self.commands], ["run", "exec", "rm"])
        launch = self.commands[0]
        self.assertIn("qit-vpn-gateway", launch)
        self.assertIn("--restart=unless-stopped", launch)
        for item in ("-p", "--privileged", "/var/run/docker.sock", p["token"], p["conf"]):
            self.assertNotIn(item, " ".join(launch) if item != "-p" else launch)
        self.assertEqual(self.commands[-1][-1], self.legacy)
        self.inventory = {self.cid: [self.info]}
        self.commands.clear()
        self.rows[0] = profile()
        self.sync()
        self.rows.append(profile())
        self.sync()
        self.rows.clear()
        self.sync()
        self.assertEqual([c[0] for c in self.commands], ["exec", "update", "exec", "rm"])

    def test_rootless_daemon_keeps_worker_sync_without_cgroups(self):
        self.inventory[self.cid] = [self.info]
        self.driver = "none"
        self.rows.append(profile())
        self.sync()
        self.assertEqual([c[0] for c in self.commands], ["exec"])

    def test_identity_rejected_before_mutations(self):
        self.rows.append(self.rows[0])
        with self.assertRaises(ValueError):
            self.sync()
        self.rows.pop()
        self.info["Config"]["Labels"][host.OWNER] = "foreign"
        self.inventory[self.cid] = [self.info]
        with self.assertRaises(ValueError):
            self.sync()
        self.assertEqual(self.commands, [])

    def test_stalled_control_restarts_and_rehydrates_only_on_transport_failure(self):
        self.inventory[self.cid] = [self.info]
        docker = self.docker
        for code in (75, 1):
            self.commands.clear()

            def failed(*args, **kwargs):
                result = docker(*args, **kwargs)
                if args[0] == "exec" and len(self.commands) == 1:
                    raise subprocess.CalledProcessError(code, args)
                return result

            self.docker = failed
            if code == 75:
                self.sync()
                self.assertEqual([c[0] for c in self.commands], ["exec", "restart", "exec"])
            else:
                with self.assertRaises(subprocess.CalledProcessError):
                    self.sync()
                self.assertEqual([c[0] for c in self.commands], ["exec"])


class CleanTemplate(unittest.TestCase):
    def test_forks_never_inherit_supervisor_inventory_or_sibling_state(self):
        state = []

        def child(worker, channel):
            os.setpgid(0, 0)
            state.append("worker" if worker else "dispatch")
            channel.sendall(json.dumps([os.getpid(), os.getpgrp(), state]).encode() + b"\n")
            channel.recv(1)

        async def check(factory):
            state.append("supervisor-only")
            for worker, role in [(True, "worker"), (False, "dispatch"), (True, "worker")]:
                async with launcher.spawn(factory, worker) as (pid, reader, writer):
                    self.assertEqual(json.loads(await asyncio.wait_for(reader.readline(), 3)), [pid, pid, [role]])

        with patch.object(launcher, "child", child), launcher.Launcher() as factory:
            asyncio.run(check(factory))
        self.assertEqual(state, ["supervisor-only"])


class Workers(unittest.IsolatedAsyncioTestCase):
    def test_control_refuses_connections_from_workers_and_dispatcher(self):
        stream = Mock()
        stream.getsockopt.return_value = struct.pack("3i", 10, 0, 0)
        with patch.object(Path, "read_text") as status:
            for effective in ("0000000000001000", "0000000000000000"):
                status.return_value = "CapEff:\t" + effective + "\n"
                with self.assertRaises(ValueError):
                    supervisor.check_controller(stream)
            status.return_value = "CapEff:\t0000000000201000\n"
            supervisor.check_controller(stream)

    async def test_reconcile_only_changed_workers(self):
        first, second = profile(), profile()
        manager = supervisor.Supervisor(Mock())

        async def live(control, row, slot):
            await asyncio.Event().wait()

        with patch.object(supervisor, "supervise", live):
            await manager.apply([first, second])
            a, b = manager.workers.values()
            await manager.apply([second, first])
            self.assertEqual(list(manager.workers.values()), [a, b])
            with self.assertRaises(ValueError):
                await manager.apply([second, second])
            self.assertEqual(list(manager.workers.values()), [a, b])
            new = dict(first, generation=str(uuid.uuid4()))
            await manager.apply([new, second])
            self.assertTrue(a[2].cancelled())
            self.assertEqual(manager.workers[second["id"]], b)
            self.assertNotEqual(vpn.channel(vpn.identity(first)), vpn.channel(vpn.identity(new)))
            await manager.apply([second])
            self.assertEqual(list(manager.workers.values()), [b])
            await manager.apply([])
            self.assertTrue(b[2].cancelled())

    async def test_worker_exit_and_missing_heartbeat_backoff(self):
        worker = Mock(pid=123)
        worker.stdin.drain = AsyncMock()
        worker.stdin.wait_closed = AsyncMock()
        control = Mock()
        control.request.return_value = worker.pid
        worker.stdout.readline = AsyncMock(side_effect=[b"isolated\n", b"alive\n", b"", b"isolated\n", TimeoutError()])
        with patch.object(supervisor, "endpoint", AsyncMock(return_value="8.8.8.8")), \
             patch.object(asyncio, "open_unix_connection", AsyncMock(return_value=(worker.stdout, worker.stdin))), \
             patch.object(vpn, "run"), patch.object(Path, "unlink"), \
             patch.object(supervisor.os, "killpg") as kill, \
             patch.object(asyncio, "sleep", AsyncMock(side_effect=[None, asyncio.CancelledError()])) as pause:
            with self.assertRaises(asyncio.CancelledError):
                await supervisor.supervise(control, profile(), 2)
            self.assertEqual([c.args for c in pause.await_args_list], [(1,), (2,)])
            self.assertEqual([c.args for c in kill.call_args_list], [(123, signal.SIGKILL)] * 2)
            self.assertEqual(worker.stdin.wait_closed.await_count, 2)
            self.assertEqual(worker.stdin.write_eof.call_count, 2)

    def test_launcher_failure_drops_only_the_broken_channel(self):
        factory = launcher.Launcher()
        factory.pid = 99
        old = factory.control = Mock()
        old.recv.return_value = b""

        def replace(clean):
            self.assertFalse(clean)
            factory.control = Mock()
            factory.control.recv.return_value = struct.pack("i", 777)

        with patch.object(launcher.socket, "send_fds"), patch.object(launcher.os, "kill") as kill, \
             patch.object(launcher.os, "waitpid") as wait, patch.object(factory, "_start", replace):
            with self.assertRaises(struct.error):
                factory.request(True, Mock())
            old.close.assert_called_once()
            kill.assert_called_once_with(99, signal.SIGKILL)
            wait.assert_called_once_with(99, 0)
            self.assertEqual(factory.request(True, Mock()), 777)

    def test_interface_health_checks_link_and_ipv4_without_spawning_ip(self):
        with patch.object(vpn, "run") as run, patch.object(vpn.fcntl, "ioctl") as ioctl:
            up = struct.pack("16xH", 1)
            ioctl.side_effect = [bytes(40), up, OSError(), up, bytes(40)]
            self.assertFalse(vpn.has_address("wg0"))
            self.assertFalse(vpn.has_address("wg0"))
            self.assertTrue(vpn.has_address("wg0"))
            run.assert_not_called()

    def test_wireguard_health_requires_recent_handshake_and_link(self):
        with patch.object(vpn.time, "time", return_value=1000), patch.object(vpn.time, "monotonic", return_value=200), \
             patch.object(vpn, "has_address", return_value=True) as up, patch.object(vpn, "run") as run:
            run.return_value = "peer\t0"
            vpn.check_tunnel("wg0", None, 160)
            with self.assertRaises(ValueError):
                vpn.check_tunnel("wg0", None, 100)
            run.return_value = "peer\t700"
            with self.assertRaises(ValueError):
                vpn.check_tunnel("wg0", None, 100)
            run.return_value = "peer\t950"
            vpn.check_tunnel("wg0", None, 100)
            up.return_value = False
            with self.assertRaises(ValueError):
                vpn.check_tunnel("wg0", None, 100)


if __name__ == "__main__":
    unittest.main()
