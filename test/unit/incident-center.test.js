const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const center = require("../../services/incidentCenter");
const { phpAvailable, skipMessage } = require("../helpers/php");
test("changing automatic repair policies requires a successful audit before any write", async t => {
  const Policy = require("../../models/IncidentPolicy");
  const audit = t.mock.method(require("../../services/audit"), "record", async () => null);
  const create = t.mock.method(Policy, "updateOne", async () => {});
  const update = t.mock.method(Policy, "findOneAndUpdate", async () => null);
  const input = { paused: false, revision: 0, rules: { redis_reconnect: true } };
  await assert.rejects(center.updatePolicies({ user: { role: "admin" } }, input), {
    statusCode: 503,
    i18nKey: "repair_center.audit_unavailable"
  });
  assert.equal(audit.mock.calls[0].arguments[1].action, "incident.policy");
  assert.equal(create.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);
});
test("diagnosis is a hypothesis and unrelated or unsupported incidents never gain a repair executor", () => {
  assert.equal(center.classify({ sample: { message: "some ordinary failure" } }), "unknown");
  assert.equal(center.classify({ sample: { error: { code: "ENOSPC" } } }), "disk");
  assert.equal(center.classify({ sample: { message: "nginx Permission denied" } }), "nginx");
  assert.equal(center.classify({ sample: { message: "github_ci_unavailable" } }), "credentials");
  assert.equal(
    center.DEFINITIONS.some(d => d.module === "credentials" || d.module === "fleet" || d.module === "database"),
    false
  );
  assert.deepEqual(
    center.DEFINITIONS.filter(d => d.auto).map(d => d.id),
    ["redis_reconnect", "config_rebuild", "permissions_rebuild"]
  );
});
test("postflight does not accept unavailable, queued or partially recovered resources", () => {
  for (const d of center.DEFINITIONS) assert.equal(center.healthy(d, {}), false, d.id);
  assert.equal(center.healthy({ id: "worker_leases" }, { state: "up", expiredLeases: 1 }), false);
  assert.equal(center.healthy({ id: "email_drain" }, { configured: true, due: 1, expiredLeases: 0 }), false);
  assert.equal(
    center.healthy({ id: "disk_cleanup" }, { mounts: [{ data: { usedPercent: 91, inodeUsedPercent: 2 } }] }),
    false
  );
  assert.equal(center.healthy({ id: "nginx_temp" }, { supported: true, healthy: true }), true);
  const mail = { configured: true, smtpReachable: true, outstanding: 0, failed: 0, due: 0, expiredLeases: 0 };
  assert.equal(center.healthy({ id: "email_drain" }, mail), true);
  assert.equal(center.healthy({ id: "email_drain" }, { ...mail, smtpReachable: false }), false);
  assert.equal(center.healthy({ id: "email_drain" }, { ...mail, outstanding: 1 }), false);
  assert.equal(center.healthy({ id: "email_drain" }, { ...mail, failed: 1 }), false);
});
test(
  "Nginx adapter is revision-bound, refuses unmanaged configuration and rolls back failed syntax checks",
  { skip: !phpAvailable && skipMessage },
  () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "incident-nginx-"));
    for (const dir of ["etc/nginx/conf.d", "var/cache/nginx", "tmp", "state"])
      fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    fs.writeFileSync(path.join(tmp, "etc/nginx/nginx.conf"), "user www-data;\nevents {}\nhttp {}\n");
    const agent = path.resolve(__dirname, "../../scripts/admin-operations-agent.php");
    const script = `define('AO_INCIDENT_ROOT',${JSON.stringify(tmp)});define('AO_STATE_DIR',${JSON.stringify(path.join(tmp, "state"))});require ${JSON.stringify(agent)};
    $reloads=0;$reject=false;$nginx=0;
    $run=function($parts,$seconds=3,$max=131072)use(&$reloads,&$reject,&$nginx){if($parts[0]==='/usr/sbin/nginx'){ $nginx++;if($reject){$reject=false;throw new RuntimeException('syntax');}}if($parts[0]==='systemctl')$reloads++;return '';};
    $account=['uid'=>${fs.statSync(tmp).uid},'gid'=>${fs.statSync(tmp).gid}];
    $before=aoIncidentNginxCheck($run,$account);$result=aoIncidentNginxApply(['revision'=>$before['revision']],$run,$account);
    $stale=false;try{aoIncidentNginxApply(['revision'=>$before['revision']],$run,$account);}catch(Throwable $e){$stale=true;}
    $file=AO_INCIDENT_ROOT.'/etc/nginx/conf.d/ismd5-edge-temp.conf';$saved=file_get_contents($file);file_put_contents($file,'unmanaged');$unsupported=!aoIncidentNginxCheck($run,$account)['supported'];file_put_contents($file,$saved);
    $revision=aoIncidentNginxCheck($run,$account)['revision'];$calls=0;$fail=function($parts,$seconds=3,$max=131072)use(&$calls,$run){if($parts[0]==='/usr/sbin/nginx'&&++$calls===2)throw new RuntimeException('syntax');return $run($parts,$seconds,$max);};
    $rollback=false;try{aoIncidentNginxApply(['revision'=>$revision],$fail,$account);}catch(Throwable $e){$rollback=$e->getMessage()==='nginx_rolled_back'&&file_get_contents($file)===$saved;}
    echo json_encode(['verified'=>$result['verified'],'stale'=>$stale,'unsupported'=>$unsupported,'rollback'=>$rollback]);`;
    try {
      const out = JSON.parse(execFileSync("php", ["-r", script], { encoding: "utf8", timeout: 15000 }));
      assert.deepEqual(out, { verified: true, stale: true, unsupported: true, rollback: true });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
);
