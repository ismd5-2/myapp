"""Authenticated bounded CLI bridge: no shell, arbitrary flags, public ports or Docker socket."""
import csv, hmac, json, os, re, resource, selectors, shutil, signal, subprocess, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TOOL = os.environ.get("OSINT_TOOL", "")
VERSION = os.environ.get("OSINT_VERSION", "")
KEY = Path(os.environ.get("OSINT_KEY_FILE", "/run/secrets/osint_key")).read_text().strip() if __name__ == "__main__" else "test-only"
LIMIT, TIMEOUT = 1024 * 1024, 180
lock, slots = threading.Lock(), threading.BoundedSemaphore(1)
processes, cancelled = {}, {}

def validate(target, kind):
    if not isinstance(target, str):
        raise ValueError("target")
    if TOOL == "sherlock":
        if kind != "username" or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,59}", target):
            raise ValueError("target")
    elif kind != "domain" or len(target) > 253 or not re.fullmatch(r"(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}", target) or target.lower().endswith((".local", ".localhost", ".internal")):
        raise ValueError("target")
    return target

def command(target, directory):
    output = str(Path(directory) / "results")
    if TOOL == "sherlock":
        return ["sherlock", target, "--csv", "--folderoutput", directory, "--timeout", "8", "--no-color"], directory
    if TOOL == "spiderfoot":
        return ["python", "/opt/spiderfoot/sf.py", "-s", target, "-m", "sfp_crt", "-o", "json", "-q", "-max-threads", "1"], "/opt/spiderfoot"
    if TOOL == "theharvester":
        return ["theHarvester", "-d", target, "-b", "crtsh", "-l", "100", "-f", output], directory
    if TOOL == "amass":
        return ["amass", "enum", "-passive", "-r", "127.0.0.11", "-tr", "127.0.0.11", "-dns-qps", "5", "-d", target, "-timeout", "2", "-o", output + ".txt", "-dir", directory], directory
    raise ValueError("tool")

def limits():
    resource.setrlimit(resource.RLIMIT_FSIZE, (64 * LIMIT, 64 * LIMIT))
    resource.setrlimit(resource.RLIMIT_NOFILE, (256, 256))

def kill(process):
    try: os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError: pass

def extract(directory, output):
    entries = []
    raw = re.sub(r"\x1b\[[0-9;]*m", "", output.decode("utf8", errors="replace"))
    if TOOL == "sherlock":
        for file in Path(directory).glob("*.csv"):
            if file.stat().st_size > LIMIT: raise ValueError("output_limit")
            with file.open(newline="") as stream:
                for row in csv.DictReader(stream):
                    if str(row.get("exists", "")).lower() in ("yes", "true"): entries.append(row)
    elif TOOL == "amass":
        file = Path(directory) / "results.txt"
        if file.exists():
            if file.stat().st_size > LIMIT: raise ValueError("output_limit")
            entries = list(dict.fromkeys(file.read_text().splitlines()))
    elif TOOL == "theharvester":
        file = Path(directory) / "results.json"
        if file.exists():
            if file.stat().st_size > LIMIT: raise ValueError("output_limit")
            value = json.loads(file.read_text())
            entries = [{"type": name, "value": item} for name, values in value.items() for item in (values if isinstance(values, list) else [values])]
    else:
        value = json.loads(raw)
        if not isinstance(value, list): raise ValueError("invalid_output")
        entries = value
    result = {"tool": TOOL, "version": VERSION, "entries": entries[:1000], "truncated": len(entries) > 1000, "output": raw[:30000]}
    if len(json.dumps(result).encode()) > LIMIT: raise ValueError("output_limit")
    return result

def run_scan(scan_id, target, kind):
    validate(target, kind)
    if not slots.acquire(blocking=False): raise BlockingIOError("worker_busy")
    process = None
    try:
        with tempfile.TemporaryDirectory(prefix="osint-") as directory:
            args, cwd = command(target, directory)
            with lock:
                for key, date in list(cancelled.items()):
                    if time.monotonic() - date > 600: del cancelled[key]
                if scan_id in processes or scan_id in cancelled: raise ValueError("cancelled_or_duplicate")
                process = subprocess.Popen(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True, env={**os.environ, "HOME": directory, "TMPDIR": directory})
                processes[scan_id] = process
            chunks, length, deadline = [], 0, time.monotonic() + TIMEOUT
            selector = selectors.DefaultSelector()
            selector.register(process.stdout, selectors.EVENT_READ)
            try:
                while True:
                    if time.monotonic() > deadline: raise TimeoutError("worker_timeout")
                    if selector.select(0.2):
                        chunk = os.read(process.stdout.fileno(), 8192)
                        if not chunk: break
                        length += len(chunk)
                        if length > LIMIT: raise ValueError("output_limit")
                        chunks.append(chunk)
                code = process.wait(timeout=5)
                if code: raise ValueError("tool_failed_" + str(code))
                return extract(directory, b"".join(chunks))
            finally: selector.close()
    finally:
        if process is not None:
            kill(process)
            process.wait(timeout=5)
            process.stdout.close()
        with lock: processes.pop(scan_id, None)
        slots.release()

def ready():
    executable = {"sherlock": "sherlock", "spiderfoot": "python", "theharvester": "theHarvester", "amass": "amass"}.get(TOOL)
    return bool(executable and shutil.which(executable) and (TOOL != "spiderfoot" or Path("/opt/spiderfoot/sf.py").is_file()))

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"
    def log_message(self, *args): pass
    def setup(self):
        super().setup()
        self.connection.settimeout(TIMEOUT + 10)
    def reply(self, status, value):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try: self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError): pass
    def authorized(self):
        return bool(KEY) and hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + KEY)
    def do_GET(self):
        if not self.authorized(): return self.reply(401, {"error": "unauthorized"})
        if self.path != "/health": return self.reply(404, {"error": "not_found"})
        self.reply(200, {"tool": TOOL, "version": VERSION, "ready": ready()})
    def do_POST(self):
        if not self.authorized(): return self.reply(401, {"error": "unauthorized"})
        if self.path not in ("/run", "/cancel"): return self.reply(404, {"error": "not_found"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 1 or size > 4096: return self.reply(413, {"error": "body_limit"})
            body = json.loads(self.rfile.read(size))
            scan_id = body.get("id", "")
            if not isinstance(scan_id, str) or not re.fullmatch(r"[a-f0-9]{24}", scan_id): raise ValueError("id")
            if self.path == "/cancel":
                with lock:
                    cancelled[scan_id] = time.monotonic()
                    if scan_id in processes: kill(processes[scan_id])
                return self.reply(200, {"cancelled": True})
            self.reply(200, run_scan(scan_id, body.get("target"), body.get("kind")))
        except BlockingIOError: self.reply(429, {"error": "worker_busy"})
        except TimeoutError: self.reply(504, {"error": "worker_timeout"})
        except (ValueError, KeyError, TypeError) as error:
            reason = str(error) if re.fullmatch(r"tool_failed_-?[0-9]+|output_limit|invalid_output|target|id|cancelled_or_duplicate", str(error)) else "invalid_or_failed"
            self.reply(400, {"error": reason})
        except Exception: self.reply(502, {"error": "worker_failed"})

if __name__ == "__main__":
    if len(KEY) < 32 or not ready(): raise SystemExit("OSINT worker is not configured")
    limits()
    ThreadingHTTPServer(("0.0.0.0", 8765), Handler).serve_forever()
