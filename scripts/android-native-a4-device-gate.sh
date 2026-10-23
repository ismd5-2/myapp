#!/usr/bin/env bash
# No mutation by default; use --install or explicitly authorized --fresh-install.
set -euo pipefail
exec python3 "$(dirname "${BASH_SOURCE[0]}")/android-native-a4-device-gate.py" "$@"
