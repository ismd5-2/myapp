#!/usr/bin/env bash
# Sourced only from the immutable checkout of the hosted publisher.
ghcr_hosted_builder() {
  [[ "${GITHUB_ACTIONS:-}" == true &&
     "${RUNNER_ENVIRONMENT:-}" == github-hosted &&
     "${RUNNER_OS:-}" == Linux && "${RUNNER_ARCH:-}" == X64 &&
     "${GITHUB_EVENT_NAME:-}" == workflow_dispatch &&
     "${GITHUB_REF:-}" == refs/heads/main &&
     "${GITHUB_JOB:-}" == build &&
     "${GITHUB_REPOSITORY:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ &&
     "${GITHUB_WORKFLOW_REF:-}" == "$GITHUB_REPOSITORY/.github/workflows/portable-build-ghcr.yml@refs/heads/main" &&
     "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ &&
     "${TARGET_SHA:-}" == "$GITHUB_SHA" && "$(id -un)" == runner &&
     "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
}
