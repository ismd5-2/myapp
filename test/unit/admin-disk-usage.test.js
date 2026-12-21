"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { phpAvailable, skipMessage } = require("../helpers/php");
const fixture = path.join(__dirname, "../../scripts/admin-operations-agent.php");
const php = (script, input = {}) =>
  JSON.parse(
    execFileSync(
      "php",
      ["-r", "require $argv[1]; $input=json_decode(stream_get_contents(STDIN),true); " + script, fixture],
      { input: JSON.stringify(input), encoding: "utf8" }
    )
  );
test("Disk usage accounts for local blocks without following mounts, symlinks or duplicate links", () => {
  execFileSync("python3", ["-B", path.join(__dirname, "admin-disk-usage.test.py")], { timeout: 20000 });
});
function phpTest(name, run) {
  test(name, { skip: !phpAvailable && skipMessage }, run);
}
const day = 86400,
  now = 1800000000;
function sample(used, allocated, opts = {}) {
  return {
    disks: [
      {
        id: "one",
        scope: "v1",
        used,
        other: used - allocated,
        partial: false,
        groups: { files: { allocated, logical: allocated, partial: false } },
        ...opts
      }
    ]
  };
}
const record = (history, current, at, host = "node-a") =>
  php("echo json_encode(aoDiskRecord($input[0],$input[1],$input[2],$input[3]));", [history, current, host, at]);
phpTest("Hourly disk history compares 24h and 7d only within the same measurement scope", () => {
  const week = record({}, sample(100, 70), now - day * 7);
  const yesterday = record(week, sample(130, 80), now - day);
  const today = record(yesterday, sample(120, 90), now);
  const disk = today.latest.disks[0];
  assert.deepEqual(disk.day, { at: now - day, used: -10, groups: { files: 10 }, other: -20 });
  assert.deepEqual(disk.week, { at: now - day * 7, used: 20, groups: { files: 20 }, other: 0 });
  assert.equal(record(yesterday, sample(120, 90, { scope: "v2" }), now).latest.disks[0].day, null);
  assert.equal(record(yesterday, sample(120, 90, { id: "two" }), now).latest.disks[0].day, null);
  assert.equal(record(yesterday, sample(120, 90), now, "node-b").latest.disks[0].day, null);
  assert.equal(record(yesterday, sample(120, 90), now + 7200).latest.disks[0].day, null);
});
phpTest("Partial groups do not produce false growth or unclassified deltas", () => {
  const history = record({}, sample(100, 60), now - day);
  const current = sample(120, 20, { partial: true });
  current.disks[0].groups.files.partial = true;
  const disk = record(history, current, now).latest.disks[0];
  assert.equal(disk.day.used, 20);
  assert.equal(disk.day.other, null);
  assert.equal(disk.day.groups.files, undefined);
  assert.equal(disk.week, null);
});
phpTest("The hourly cache is bounded, merges duplicates and expires old points", () => {
  const info = php(
    `
 $record=[];
 for($i=0;$i<500;$i++)$record=aoDiskRecord($record,$input,'sample',1700000000+$i*1800);
 echo json_encode([count($record['points']),$record['latest']['disks'][0]['week']['used']]);`,
    sample(1024, 900)
  );
  assert.ok(info[0] <= 170);
  assert.equal(info[1], 0);
});
phpTest("Volume classification is restricted to local named volumes with known destinations", () => {
  const volume = (name, destination, type = "volume") => ({
    source: "/var/lib/docker/volumes/" + name + "/_data",
    destination,
    type
  });
  const mounts = [
    volume("data", "/data/db"),
    volume("logs", "/etc"),
    volume("uploads", "/app/addon-data"),
    volume("../escape", "/app/backups"),
    volume("root", "/app/backups", "bind")
  ];
  const extract = mounts => php("echo json_encode(aoDiskVolumes($input));", { data: { items: [{ mounts }] } });
  assert.deepEqual(extract(mounts), { data: "mongodb", uploads: "files" });
});
