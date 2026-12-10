const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { resolve } = require("node:path");
const test = require("node:test");

const collector = resolve(__dirname, "../../scripts/url-blocklist-counter.py");

test("Nginx counter preserves counts and resets coverage after a collector gap", () => {
  const result = spawnSync(
    "python3",
    [
      "-IB",
      "-c",
      String.raw`
import importlib.util
import json
import os
import socket
import sys
import tempfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("collector", sys.argv[1])
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)
start = 1_800_000_000
suffix = b"a" * 20
old_hour = str(start // 3600 - 1)
hour = str(start // 3600)
message = b"<190>Dec  9 06:00:00 qblock: blocklist_count " + suffix + b" 1800000000.123"
assert collector.event_hour(message, suffix, start) == int(hour)
assert collector.event_hour(message, b"b" * 20, start) is None
assert collector.event_hour(message, suffix, start + 601) is None

class Socket:
    family = socket.AF_UNIX
    type = socket.SOCK_DGRAM
    def settimeout(self, seconds):
        assert seconds > 0
    def recv(self, size):
        assert size == 128
        return message

wall = iter([start, start, start + 1, start + 100])
clock = iter([0, 0, 0, 1, 15, 15])
collector.time.time = lambda: next(wall)
collector.time.monotonic = lambda: next(clock)
with tempfile.TemporaryDirectory() as directory:
    path = Path(directory, "example.counts")
    directory_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        collector.save(path, directory_fd, {"asOf": start - 120, "hours": {old_hour: 2}})
        try:
            collector.collect(Socket(), path, directory_fd, suffix)
        except StopIteration:
            pass
        data = json.loads(path.read_bytes())
        assert data == {"asOf": start + 100, "coverageSince": start + 100, "hours": {old_hour: 2, hour: 1}}, data
        assert collector.read_hours(path) == data["hours"]
    finally:
        os.close(directory_fd)
`,
      collector
    ],
    { encoding: "utf8", timeout: 5000 }
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
