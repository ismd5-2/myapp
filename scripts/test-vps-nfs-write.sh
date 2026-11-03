#!/bin/bash
# Requires root, Docker, an existing fleet-storage image and an unused loopback port.
# All exports, files and mounts belong to this regression; no production data is used.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "root_required" >&2; exit 1; }
[ -z "$(ss -H -ltn 'sport = :47949')" ] || { echo "test_port_busy" >&2; exit 1; }
quangit_source_root=$(cd -- "$(dirname -- "$0")/.." && pwd)
quangit_default_hash=$(sha256sum "$quangit_source_root/deploy/Dockerfile.fleet-storage")
quangit_test_image=${VPS_NFS_TEST_IMAGE:-quangit-fleet-storage:${quangit_default_hash:0:16}}
docker image inspect "$quangit_test_image" >/dev/null
quangit_test_root=$(mktemp -d /tmp/quangit-nfs-cap.XXXXXXXX)
quangit_test_container="quangit-nfs-test-$(basename "$quangit_test_root")"
chmod 755 "$quangit_test_root"
mkdir "$quangit_test_root/data" "$quangit_test_root/client" "$quangit_test_root/state"
chown 1000:1000 "$quangit_test_root/data"
cleanup() {
  if mountpoint -q "$quangit_test_root/client"; then
    umount "$quangit_test_root/client" || { echo "test_mount_cleanup_failed: $quangit_test_root" >&2; return 1; }
  fi
  docker rm -f "$quangit_test_container" >/dev/null 2>&1 || true
  rm -rf -- "$quangit_test_root"
}
trap cleanup EXIT
cat > "$quangit_test_root/ganesha.conf" <<'EOF'
NFS_CORE_PARAM { Protocols = 4; NFS_Port = 47949; Bind_Addr = 127.0.0.1; Enable_NLM = false; Enable_RQUOTA = false; fsid_device = true; }
NFSv4 { Delegations = false; Graceless = true; }
EXPORT { Export_Id = 99; Path = /exports/probe; Pseudo = /probe; Access_Type = RW; Squash = All_Squash; Anonymous_uid = 1000; Anonymous_gid = 1000; Protocols = 4; Transports = TCP; SecType = sys; FSAL { Name = VFS; } CLIENT { Clients = 127.0.0.1; Access_Type = RW; } }
EOF
php -r 'require $argv[1]; echo json_encode(vpStorageCapabilities());' "$quangit_source_root/scripts/vps-primary-agent.php" > "$quangit_test_root/caps.json"
node -e 'const fs=require("fs");const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(!a.every(x=>/^--cap-(?:add|drop)=[A-Z_]+$/.test(x)))throw Error("invalid_test_capabilities");console.log(a.join(String.fromCharCode(10)));' "$quangit_test_root/caps.json" > "$quangit_test_root/caps.args"
for quangit_mode in baseline fixed; do
  quangit_caps=(--cap-drop=ALL --cap-add=DAC_READ_SEARCH --cap-add=SETUID --cap-add=SETGID)
  if [ "$quangit_mode" = fixed ]; then readarray -t quangit_caps < "$quangit_test_root/caps.args"; fi
  docker run -d --name "$quangit_test_container" --network host "${quangit_caps[@]}" --security-opt=no-new-privileges --security-opt=seccomp=unconfined --memory=128m --pids-limit=96 -v "$quangit_test_root/ganesha.conf:/etc/ganesha/ganesha.conf:ro" -v "$quangit_test_root/data:/exports/probe" -v "$quangit_test_root/state:/var/lib/nfs" "$quangit_test_image" >/dev/null
  for quangit_wait in $(seq 1 15); do if mount -i -t nfs4 -o addr=127.0.0.1,clientaddr=127.0.0.1,vers=4.1,port=47949,proto=tcp,soft,timeo=10,retrans=1 127.0.0.1:/probe "$quangit_test_root/client" 2>/dev/null; then break; fi; sleep 1; done
  mountpoint -q "$quangit_test_root/client"
  node - "$quangit_test_root/client" "$quangit_mode" <<'JS'
const fs=require("fs"),assert=require("assert/strict");process.setgid(1000);process.setuid(1000);const mode=process.argv[3],p=process.argv[2]+"/"+mode+".txt";try{fs.writeFileSync(p,"owned diagnostic",{flag:"wx",mode:0o600});if(mode==="baseline")throw Error("baseline_must_reproduce_EPERM");assert.equal(fs.statSync(p).uid,1000);assert.equal(fs.readFileSync(p,"utf8"),"owned diagnostic");fs.chmodSync(p,0o640);fs.renameSync(p,p+".renamed");fs.unlinkSync(p+".renamed");console.log(JSON.stringify({mode,create:true,read:true,chmod:true,rename:true,remove:true}));}catch(e){if(mode==="baseline"&&e.code==="EPERM")console.log(JSON.stringify({mode,expected:e.code}));else{console.error(e.code||e.message);process.exitCode=1;}}
JS
  umount "$quangit_test_root/client"
  docker rm -f "$quangit_test_container" >/dev/null
done
