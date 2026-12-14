#!/bin/bash
# Requires root, Docker, an existing fleet-storage image and an unused loopback port.
# All exports, files and mounts belong to this regression; no production data is used.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "root_required" >&2; exit 1; }
[ -z "$(ss -H -ltn 'sport = :47949')" ] || { echo "test_port_busy" >&2; exit 1; }
ismd5_source_root=$(cd -- "$(dirname -- "$0")/.." && pwd)
ismd5_default_hash=$(sha256sum "$ismd5_source_root/deploy/Dockerfile.fleet-storage")
ismd5_test_image=${VPS_NFS_TEST_IMAGE:-ismd5-fleet-storage:${ismd5_default_hash:0:16}}
docker image inspect "$ismd5_test_image" >/dev/null
ismd5_test_root=$(mktemp -d /tmp/ismd5-nfs-cap.XXXXXXXX)
ismd5_test_container="ismd5-nfs-test-$(basename "$ismd5_test_root")"
chmod 755 "$ismd5_test_root"
mkdir "$ismd5_test_root/data" "$ismd5_test_root/client" "$ismd5_test_root/state"
chown 1000:1000 "$ismd5_test_root/data"
cleanup() {
  if mountpoint -q "$ismd5_test_root/client"; then
    umount "$ismd5_test_root/client" || { echo "test_mount_cleanup_failed: $ismd5_test_root" >&2; return 1; }
  fi
  docker rm -f "$ismd5_test_container" >/dev/null 2>&1 || true
  rm -rf -- "$ismd5_test_root"
}
trap cleanup EXIT
cat > "$ismd5_test_root/ganesha.conf" <<'EOF'
NFS_CORE_PARAM { Protocols = 4; NFS_Port = 47949; Bind_Addr = 127.0.0.1; Enable_NLM = false; Enable_RQUOTA = false; fsid_device = true; }
NFSv4 { Delegations = false; Graceless = true; }
EXPORT { Export_Id = 99; Path = /exports/probe; Pseudo = /probe; Access_Type = RW; Squash = All_Squash; Anonymous_uid = 1000; Anonymous_gid = 1000; Protocols = 4; Transports = TCP; SecType = sys; FSAL { Name = VFS; } CLIENT { Clients = 127.0.0.1; Access_Type = RW; } }
EOF
php -r 'require $argv[1]; echo json_encode(vpStorageCapabilities());' "$ismd5_source_root/scripts/vps-primary-agent.php" > "$ismd5_test_root/caps.json"
node -e 'const fs=require("fs");const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(!a.every(x=>/^--cap-(?:add|drop)=[A-Z_]+$/.test(x)))throw Error("invalid_test_capabilities");console.log(a.join(String.fromCharCode(10)));' "$ismd5_test_root/caps.json" > "$ismd5_test_root/caps.args"
for ismd5_mode in baseline fixed; do
  ismd5_caps=(--cap-drop=ALL --cap-add=DAC_READ_SEARCH --cap-add=SETUID --cap-add=SETGID)
  if [ "$ismd5_mode" = fixed ]; then readarray -t ismd5_caps < "$ismd5_test_root/caps.args"; fi
  docker run -d --name "$ismd5_test_container" --network host "${ismd5_caps[@]}" --security-opt=no-new-privileges --security-opt=seccomp=unconfined --memory=128m --pids-limit=96 -v "$ismd5_test_root/ganesha.conf:/etc/ganesha/ganesha.conf:ro" -v "$ismd5_test_root/data:/exports/probe" -v "$ismd5_test_root/state:/var/lib/nfs" "$ismd5_test_image" >/dev/null
  for ismd5_wait in $(seq 1 15); do if mount -i -t nfs4 -o addr=127.0.0.1,clientaddr=127.0.0.1,vers=4.1,port=47949,proto=tcp,soft,timeo=10,retrans=1 127.0.0.1:/probe "$ismd5_test_root/client" 2>/dev/null; then break; fi; sleep 1; done
  mountpoint -q "$ismd5_test_root/client"
  node - "$ismd5_test_root/client" "$ismd5_mode" <<'JS'
const fs=require("fs"),assert=require("assert/strict");process.setgid(1000);process.setuid(1000);const mode=process.argv[3],p=process.argv[2]+"/"+mode+".txt";try{fs.writeFileSync(p,"owned diagnostic",{flag:"wx",mode:0o600});if(mode==="baseline")throw Error("baseline_must_reproduce_EPERM");assert.equal(fs.statSync(p).uid,1000);assert.equal(fs.readFileSync(p,"utf8"),"owned diagnostic");fs.chmodSync(p,0o640);fs.renameSync(p,p+".renamed");fs.unlinkSync(p+".renamed");console.log(JSON.stringify({mode,create:true,read:true,chmod:true,rename:true,remove:true}));}catch(e){if(mode==="baseline"&&e.code==="EPERM")console.log(JSON.stringify({mode,expected:e.code}));else{console.error(e.code||e.message);process.exitCode=1;}}
JS
  umount "$ismd5_test_root/client"
  docker rm -f "$ismd5_test_container" >/dev/null
done
