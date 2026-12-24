#!/bin/sh
set -eu
npm ci --ignore-scripts --no-fund --no-audit --omit=dev
npm pack --ignore-scripts --silent @soketi/soketi@1.6.1
echo "dbee79a6eb62f6034f9c621e945390b3b678fef518119f75760f15cb30d29a54  soketi-soketi-1.6.1.tgz" | sha256sum -c -
mkdir upstream unpacked
tar -xzf soketi-soketi-1.6.1.tgz -C unpacked
mv unpacked/package/LICENSE unpacked/package/dist upstream/
rm -rf unpacked
rm soketi-soketi-1.6.1.tgz
node -e 'require("./upstream/dist/ws-handler"); require("./upstream/dist/adapters/local-adapter")'
