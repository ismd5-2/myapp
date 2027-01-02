# Soketi for the single-node Realtime service

This directory is offered under [AGPL-3.0-only](https://github.com/soketi/soketi/blob/5d188786beaf683aca2115a6247dcdc15c29ac77/LICENSE). The upstream copyright and license are included in the built image at `/engine/upstream/LICENSE`.

The Dockerfile verifies the npm archive for [Soketi 1.6.1](https://github.com/soketi/soketi/tree/5d188786beaf683aca2115a6247dcdc15c29ac77) before extracting the original JavaScript build. Directory lookup, HTTP routing, telemetry, resource bounds, revocation and the WebSocket transport adapter were written for this project. They use Soketi's App, WsHandler, channel managers and LocalAdapter with the ws transport. The upstream CLI, uWebSockets.js native binary and database drivers are not installed.

The corresponding source is the commit named in the Dashboard source link, including this directory and the [deployment files](../../deploy). Keep that link public and pinned to the exact deployed revision, including local changes. The upstream TypeScript source is linked above. A source archive is available from GitHub's Code menu on each revision.

Build from the repository root with `docker build -t realtime-engine:local ops/soketi`. Runtime dependencies are pinned in the lockfile. The only control connection is the private Unix socket on the shared volume. See [the operations guide](../../docs/REALTIME_APPS.md) for configuration, recovery, limitations and acceptance checks.
