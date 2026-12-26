#!/usr/bin/env bash
# E2E: prove a scaffolded installation typechecks, runs and takes an upload
# against a packed @headless-lms/server.
# Prereq: docker, with ports 8000, 8005 and 8006 free.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WORK="$(mktemp -d)"
SERVER_PID=""
STORAGE="e2e-lms-s3"
STORAGE_IMAGE="chrislusf/seaweedfs@sha256:f26673b1a6c7545d8b68f70513ebe07b71d2c5d1173357039e5b679bcb5ea168"

cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  docker rm -f "$STORAGE" >/dev/null 2>&1 || true
  if [ -f "$WORK/e2e-lms/docker-compose.yml" ]; then
    (cd "$WORK/e2e-lms" && docker compose down -v) || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

if lsof -i :8000 -sTCP:LISTEN -t >/dev/null 2>&1; then
  echo "ERROR: port 8000 is already in use — stop the stray process (e.g. a dev API) and re-run." >&2
  exit 1
fi

# @headless-lms/server ships as an unbundled transpile (dist mirrors src/
# file-for-file), so its @headless-lms/{core,adapter-*} imports stay real
# runtime dependencies, and @headless-lms/cli depends on it for the
# migrate/seed functions. `pnpm pack` rewrites their `workspace:*` ranges to
# the local version number (e.g. "0.0.0"), which isn't published to npm — a
# plain `pnpm install` in the standalone scaffold would try to fetch it from
# the registry and 404. So we pack the scaffold's four direct dependencies
# plus their whole transitive workspace closure, and pin every one via
# `pnpm.overrides` to its local tarball, simulating what would otherwise be
# real npm-published versions.
#
# Closure of the template's deps (@headless-lms/{adapter-storage-minio,cli,
# core,server}): server pulls adapter-{auth,db,defaults}, and adapter-auth
# pulls adapter-db.
echo "==> building workspace packages"
pnpm \
  --filter @headless-lms/core \
  --filter @headless-lms/adapter-db \
  --filter @headless-lms/adapter-auth \
  --filter @headless-lms/adapter-defaults \
  --filter @headless-lms/adapter-storage-minio \
  --filter @headless-lms/server \
  --filter @headless-lms/cli \
  build

echo "==> packing the scaffold's workspace closure"
CORE_TARBALL="$(cd "$ROOT/packages/core" && pnpm pack --pack-destination "$WORK" | tail -1)"
DB_TARBALL="$(cd "$ROOT/adapters/db" && pnpm pack --pack-destination "$WORK" | tail -1)"
AUTH_TARBALL="$(cd "$ROOT/adapters/auth" && pnpm pack --pack-destination "$WORK" | tail -1)"
DEFAULTS_TARBALL="$(cd "$ROOT/adapters/defaults" && pnpm pack --pack-destination "$WORK" | tail -1)"
MINIO_TARBALL="$(cd "$ROOT/adapters/storage-minio" && pnpm pack --pack-destination "$WORK" | tail -1)"
SERVER_TARBALL="$(cd "$ROOT/packages/server" && pnpm pack --pack-destination "$WORK" | tail -1)"
CLI_TARBALL="$(cd "$ROOT/packages/cli" && pnpm pack --pack-destination "$WORK" | tail -1)"

echo "==> scaffolding into $WORK"
pnpm --filter create-headless-lms build
(cd "$WORK" && node "$ROOT/packages/create-headless-lms/dist/index.js" e2e-lms --yes)

echo "==> installing with the packed server (workspace closure pinned to local tarballs)"
(cd "$WORK/e2e-lms" && \
  npm pkg set "dependencies.@headless-lms/server=file:$SERVER_TARBALL" && \
  npm pkg set "dependencies.@headless-lms/cli=file:$CLI_TARBALL" && \
  npm pkg set "dependencies.@headless-lms/core=file:$CORE_TARBALL" && \
  npm pkg set "dependencies.@headless-lms/adapter-storage-minio=file:$MINIO_TARBALL" && \
  npm pkg set "pnpm.overrides[@headless-lms/core]=file:$CORE_TARBALL" && \
  npm pkg set "pnpm.overrides[@headless-lms/adapter-db]=file:$DB_TARBALL" && \
  npm pkg set "pnpm.overrides[@headless-lms/adapter-auth]=file:$AUTH_TARBALL" && \
  npm pkg set "pnpm.overrides[@headless-lms/adapter-defaults]=file:$DEFAULTS_TARBALL" && \
  npm pkg set "pnpm.overrides[@headless-lms/adapter-storage-minio]=file:$MINIO_TARBALL" && \
  npm pkg set "pnpm.overrides[@headless-lms/server]=file:$SERVER_TARBALL" && \
  npm pkg set "pnpm.overrides[@headless-lms/cli]=file:$CLI_TARBALL" && \
  pnpm install)

echo "==> typecheck"
(cd "$WORK/e2e-lms" && pnpm typecheck)

echo "==> start the project's Postgres, and S3 storage on the project's port"
(cd "$WORK/e2e-lms" && docker compose up -d postgres)
docker run -d --name "$STORAGE" -p 8006:8333 "$STORAGE_IMAGE" server -s3 -dir=/data
for _ in $(seq 1 60); do
  if (cd "$WORK/e2e-lms" && docker compose exec -T postgres pg_isready -h localhost -U postgres -d e2e_lms) &&
    curl -fsS -o /dev/null http://localhost:8006/; then
    break
  fi
  sleep 1
done

echo "==> migrate"
(cd "$WORK/e2e-lms" && pnpm migrate)

echo "==> boot + probe"
(cd "$WORK/e2e-lms" && pnpm build)
(cd "$WORK/e2e-lms" && pnpm start > "$WORK/server.log" 2>&1 &)
for _ in $(seq 1 30); do
  curl -sf http://localhost:8000/health > /dev/null && break
  sleep 1
done
# Find the real listener PID (not pnpm's wrapper process) so cleanup kills
# the right thing regardless of how pnpm shapes its child process tree.
SERVER_PID="$(lsof -i :8000 -sTCP:LISTEN -t 2>/dev/null | head -1)"
if ! curl -sf http://localhost:8000/docs/json > /dev/null; then
  echo "==> probe failed; server log:" >&2
  cat "$WORK/server.log" >&2
  exit 1
fi
echo "API is up"

echo "==> upload a file"
if ! node "$ROOT/packages/create-headless-lms/scripts/upload.mjs"; then
  cat "$WORK/server.log" >&2
  exit 1
fi

kill "$SERVER_PID" 2>/dev/null || true
SERVER_PID=""

echo "E2E OK"
