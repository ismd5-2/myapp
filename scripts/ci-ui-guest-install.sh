#!/usr/bin/env bash
# Fresh, unregistered KVM guest only. Media produced from APT-verified packages.
set -Eeuo pipefail
umask 022
test "$(id -u)" = 0
test "$(systemd-detect-virt)" = kvm
grep -qx admission /etc/quangit-ci-isolated-runner
test ! -e /home/qitrunner/actions-runner/.runner
test ! -S /var/run/docker.sock
install -d -m 0755 /mnt/qitui
mount -o ro /dev/disk/by-label/QITUI /mnt/qitui
trap 'cd /; umount /mnt/qitui' EXIT
cd /mnt/qitui
sha256sum -c SHA256SUMS >/dev/null
test "$(sha256sum chrome.zip | cut -d' ' -f1)" = 5a6979d0ab7cf952ea575d35164e7bdce4872b2ced8f8a215c8f8e8eda00ee09
# Do not upgrade/downgrade core guest packages. Extract signed-repository
# package payloads into a temporary directory; copy only missing browser DSOs.
stage=$(mktemp -d /tmp/qit-ui-libs.XXXXXX)
for file in /mnt/qitui/debs/*.deb; do dpkg-deb -x "$file" "$stage"; done
install -d -m 0755 /opt/qit-ci/browser /opt/qit-ci/browser-libs
python3 -m zipfile -e chrome.zip /opt/qit-ci/browser
browser=/opt/qit-ci/browser/chrome-headless-shell-linux64/chrome-headless-shell
chmod 0755 "$browser"
chmod -R a+rX /opt/qit-ci/browser
for round in {1..12}; do
  LD_LIBRARY_PATH=/opt/qit-ci/browser-libs ldd "$browser" > /tmp/qit-ui-ldd
  mapfile -t missing < <(awk '$2=="=>" && $3=="not" && $4=="found" {print $1}' /tmp/qit-ui-ldd)
  if [ "${#missing[@]}" -eq 0 ]; then break; fi
  for soname in "${missing[@]}"; do
    [[ "$soname" =~ ^lib[A-Za-z0-9_.+-]+\.so(\.[0-9]+)*$ ]]
    # Never substitute the dynamic loader or core runtime.
    case "$soname" in libc.so.*|libpthread.so.*|libdl.so.*|libm.so.*|libsystemd.so.*|libudev.so.*|libgcc_s.so.*|libstdc++.so.*) exit 1;; esac
    source=$(find "$stage/usr/lib" "$stage/lib" -name "$soname" -print -quit 2>/dev/null || true)
    test -n "$source"
    real=$(realpath "$source")
    [[ "$real" == "$stage/"* && -f "$real" ]]
    install -m 0644 "$real" "/opt/qit-ci/browser-libs/$soname"
  done
done
LD_LIBRARY_PATH=/opt/qit-ci/browser-libs ldd "$browser" | tee /tmp/qit-ui-ldd
if grep -q 'not found' /tmp/qit-ui-ldd; then exit 1; fi
install -d -m 0755 /usr/local/share/fonts/qit-ui
find "$stage/usr/share/fonts" -type f -name '*.ttf' -exec install -m 0644 {} /usr/local/share/fonts/qit-ui/ \;
if command -v fc-cache >/dev/null; then fc-cache -f /usr/local/share/fonts/qit-ui; fi
cat > /usr/local/bin/chromium <<'WRAPPER'
#!/bin/sh
export LD_LIBRARY_PATH=/opt/qit-ci/browser-libs
exec /opt/qit-ci/browser/chrome-headless-shell-linux64/chrome-headless-shell "$@"
WRAPPER
chmod 0755 /usr/local/bin/chromium
install -d -m 0700 -o qitrunner -g qitrunner /home/qitrunner/.npm
tar -xzf npm-cache.tar.gz -C /home/qitrunner/.npm --no-same-owner
chown -R qitrunner:qitrunner /home/qitrunner/.npm
install -m 0644 lock.sha256 /etc/quangit-ci-ui-lock.sha256
runuser -u qitrunner -- /usr/local/bin/chromium --version
runuser -u qitrunner -- timeout 20 /usr/local/bin/chromium --no-sandbox --disable-dev-shm-usage --dump-dom 'data:text/html,<h1>UI_GUEST_BROWSER_PASS</h1>' 2>/dev/null | grep -F UI_GUEST_BROWSER_PASS
printf 'ui\n' > /etc/quangit-ci-isolated-runner
chown root:root /etc/quangit-ci-isolated-runner
chmod 0644 /etc/quangit-ci-isolated-runner
echo UI_GUEST_TOOLS_PASS
