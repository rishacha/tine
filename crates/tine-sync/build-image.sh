#!/usr/bin/env bash
# Build the tine-sync image and push it to the GitLab container registry.
#
#   TINE_SYNC_REGISTRY=registry.rocky.home
#   TINE_SYNC_IMAGE=tine/tine               # group/project path in GitLab
#   ./crates/tine-sync/build-image.sh 0.9.3
#
# Auth: `docker login $TINE_SYNC_REGISTRY -u <user> -p <PAT|deploy-token>`
# (needs write_registry). In CI this is unnecessary — the pipeline uses the
# job token over the internal network.
set -euo pipefail

REGISTRY="${TINE_SYNC_REGISTRY:-registry.rocky.home}"
IMAGE="${TINE_SYNC_IMAGE:-tine/tine}"
VERSION="${1:-$(cargo metadata --no-deps --format-version 1 | sed -n 's/.*"name":"tine-sync","version":"\([^"]*\)".*/\1/p')}"
TAG="${REGISTRY}/${IMAGE}:${VERSION}"

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
echo "Building ${TAG} (context: ${repo_root})"
docker build -f "${repo_root}/crates/tine-sync/Dockerfile" -t "${TAG}" "${repo_root}"
docker push "${TAG}"
echo "Pushed ${TAG}"
