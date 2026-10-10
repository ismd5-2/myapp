"""Offline bridge regression tests using short synthetic CLI processes."""
import importlib.util, json, pathlib, subprocess, sys, tempfile, threading, time, unittest
spec = importlib.util.spec_from_file_location("bridge", pathlib.Path(__file__).with_name("worker.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

class Tests(unittest.TestCase):
    def setUp(self):
        worker.TOOL = "sherlock"
        worker.TIMEOUT = 2
        worker.cancelled.clear()
        self.command = worker.command
    def tearDown(self):
        worker.command = self.command
        worker.TIMEOUT = 180
    def test_validation_and_fixed_commands(self):
        for target in ["--help", "x;id", "https://x.com", "x\nwhoami"]:
            with self.assertRaises(ValueError): worker.validate(target, "username")
        worker.TOOL = "amass"
        self.assertEqual(worker.validate("quangit.pro", "domain"), "quangit.pro")
        for target in ["127.0.0.1", "a.local", "-x.com", "https://x.com"]:
            with self.assertRaises(ValueError): worker.validate(target, "domain")
        args, _ = worker.command("quangit.pro", "/tmp")
        self.assertIn("-passive", args)
        self.assertNotIn("-active", args)
    def test_csv_keeps_only_hits(self):
        with tempfile.TemporaryDirectory() as directory:
            pathlib.Path(directory, "x.csv").write_text("username,name,url_main,url_user,exists,http_status\nx,yes,https://example.com,https://example.com/x,True,200\nx,no,https://example.org,https://example.org/x,False,404\n")
            result = worker.extract(directory, b"done")
            self.assertEqual(len(result["entries"]), 1)
    def test_amass_deduplicates_and_theharvester_normalizes(self):
        with tempfile.TemporaryDirectory() as directory:
            worker.TOOL = "amass"
            pathlib.Path(directory, "results.txt").write_text("a.example.com\na.example.com\n")
            self.assertEqual(worker.extract(directory,b"")["entries"], ["a.example.com"])
            worker.TOOL = "theharvester"
            pathlib.Path(directory, "results.json").write_text('{"hosts":["a.example.com"],"emails":[]}')
            self.assertEqual(worker.extract(directory,b"")["entries"], [{"type":"hosts","value":"a.example.com"}])
    def test_timeout_and_group_reaping(self):
        worker.TIMEOUT = 0.2
        worker.command = lambda target, directory: ([sys.executable, "-c", "import time; time.sleep(10)"], directory)
        with self.assertRaises(TimeoutError): worker.run_scan("a"*24, "quang", "username")
        self.assertFalse(worker.processes)
    def test_cancel_before_launch(self):
        worker.cancelled["a"*24] = time.monotonic()
        with self.assertRaises(ValueError): worker.run_scan("a"*24, "quang", "username")
    def test_output_limit(self):
        worker.command = lambda target, directory: ([sys.executable, "-c", "print('x'*1100000)"], directory)
        with self.assertRaises(ValueError): worker.run_scan("b"*24, "quang", "username")
        self.assertFalse(worker.processes)
    def test_active_cancellation_and_capacity(self):
        worker.command = lambda target, directory: ([sys.executable, "-c", "import time; time.sleep(10)"], directory)
        errors = []
        def run():
            try: worker.run_scan("c"*24,"quang","username")
            except Exception as error: errors.append(error)
        thread = threading.Thread(target=run); thread.start()
        for _ in range(50):
            with worker.lock: process = worker.processes.get("c"*24)
            if process: break
            time.sleep(.02)
        self.assertIsNotNone(process)
        with self.assertRaises(BlockingIOError): worker.run_scan("d"*24,"quang","username")
        worker.kill(process); thread.join(3)
        self.assertFalse(thread.is_alive())
        self.assertTrue(errors)
        self.assertFalse(worker.processes)

if __name__ == "__main__": unittest.main()
