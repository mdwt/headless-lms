#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HERE="$ROOT/e2e/video"
ENV_FILE="${E2E_ENV_FILE:-$ROOT/.env}"
PROVIDER="${1:-}"
case "$PROVIDER" in
  cloudflare | mux | bunny | mediaconvert) ;;
  *)
    echo "usage: bash e2e/video/run-fake.sh <cloudflare|mux|bunny|mediaconvert> [command...]"
    exit 2
    ;;
esac
shift

API_PORT="${API_PORT:-8000}"
export FAKE_PORT="${FAKE_PORT:-8017}"
export FAKE_ORIGIN="http://localhost:$FAKE_PORT"
export E2E_API_URL="http://localhost:$API_PORT"
export E2E_ADMIN_ORIGIN="${E2E_ADMIN_ORIGIN:-http://localhost:8001}"
export E2E_STUDENT_ORIGIN="${E2E_STUDENT_ORIGIN:-http://localhost:8002}"
export E2E_RESULTS_DIR="${E2E_RESULTS_DIR:-$ROOT/e2e/results}"
export E2E_SEED_FILE="${E2E_SEED_FILE:-$ROOT/e2e/.seed.json}"
export EMAIL_SINK_DIR="${EMAIL_SINK_DIR:-$E2E_RESULTS_DIR/emails}"
export VIDEO_HOST="$PROVIDER"
export DELIVERY_URL_EXPIRY="${DELIVERY_URL_EXPIRY:-21600}"
export STORAGE_ENDPOINT="${STORAGE_ENDPOINT:-localhost}"
export STORAGE_PORT="${STORAGE_PORT:-8006}"
export STORAGE_USE_SSL="${STORAGE_USE_SSL:-false}"
export STORAGE_ACCESS_KEY="${STORAGE_ACCESS_KEY:-minioadmin}"
export STORAGE_SECRET_KEY="${STORAGE_SECRET_KEY:-minioadmin}"
export STORAGE_REGION="${STORAGE_REGION:-us-east-1}"
export STORAGE_BUCKET="${STORAGE_BUCKET:-vh-e2e-fake}"
API_LOG="$E2E_RESULTS_DIR/api-$PROVIDER.log"
FAKE_LOG="$E2E_RESULTS_DIR/fake-$PROVIDER.log"
API_PID=""
FAKE_PID=""
RUN_PID=""

fail() {
  echo "FAIL $PROVIDER: $1"
  exit 1
}

stop() {
  [[ -n "$1" ]] || return 0
  kill "$1" 2>/dev/null || return 0
  for _ in $(seq 100); do
    kill -0 "$1" 2>/dev/null || break
    sleep 0.1
  done
  kill -9 "$1" 2>/dev/null || true
  wait "$1" 2>/dev/null || true
}

interrupt() {
  trap '' INT TERM
  if [[ -n "$RUN_PID" ]]; then
    kill -TERM "$RUN_PID" 2>/dev/null || true
    wait "$RUN_PID" 2>/dev/null || true
  fi
  exit "$1"
}

cleanup() {
  trap '' INT TERM
  stop "$API_PID"
  stop "$FAKE_PID"
}

trap cleanup EXIT
trap 'interrupt 130' INT
trap 'interrupt 143' TERM

wait_for() {
  local what="$1" url="$2" pid="$3" log="$4"
  for _ in $(seq 600); do
    kill -0 "$pid" 2>/dev/null || {
      tail -n 20 "$log"
      fail "$what stopped while starting, its log is $log"
    }
    ! curl -fsS "$url" >/dev/null 2>&1 || return 0
    sleep 0.1
  done
  fail "$what did not answer on $url, its log is $log"
}

port_free() { ! (exec 3<>"/dev/tcp/localhost/$1") 2>/dev/null; }

for port in "$API_PORT" "$FAKE_PORT"; do
  port_free "$port" || fail "port $port is in use"
done
mkdir -p "$E2E_RESULTS_DIR" "$EMAIL_SINK_DIR"

set -m
node "$HERE/fake-providers.mjs" >"$FAKE_LOG" 2>&1 &
FAKE_PID=$!
set +m
wait_for "the fake" "$FAKE_ORIGIN/_fake/requests" "$FAKE_PID" "$FAKE_LOG"

storage="$([[ "$STORAGE_USE_SSL" == "true" ]] && echo https || echo http)://$STORAGE_ENDPOINT:$STORAGE_PORT"
api_env=("STORAGE_CLOUDFRONT_URL=" "STORAGE_CLOUDFRONT_KEY_PAIR_ID=" "STORAGE_CLOUDFRONT_PRIVATE_KEY=")
if [[ "$PROVIDER" == "mediaconvert" ]]; then
  api_env+=(
    "STORAGE_ADAPTER=s3"
    "STORAGE_ENDPOINT=$storage"
    "STORAGE_FORCE_PATH_STYLE=true"
    "STORAGE_PUBLIC_URL=$storage/$STORAGE_BUCKET"
  )
else
  api_env+=("STORAGE_ADAPTER=minio" "STORAGE_PUBLIC_URL=")
fi
while IFS= read -r name; do
  api_env+=("$name=")
done < <(grep -oE '"(CLOUDFLARE_STREAM|MUX|BUNNY_STREAM|AWS_MEDIACONVERT)_[A-Z_]+"' \
  "$ROOT/apps/api/src/config.ts" | tr -d '"' | sort -u)
while IFS= read -r pair; do
  api_env+=("$pair")
done < <(curl -fsS "$FAKE_ORIGIN/_fake/env/$PROVIDER" |
  jq -r 'to_entries[] | "\(.key)=\(.value)"')
api_env+=(
  "PORT=$API_PORT"
  "HOST=127.0.0.1"
  "DELIVERY_URL_EXPIRY=$DELIVERY_URL_EXPIRY"
  "BETTER_AUTH_URL=$E2E_API_URL"
  "CLIENT_ORIGIN=$E2E_ADMIN_ORIGIN"
  "ADMIN_APP_URL=$E2E_ADMIN_ORIGIN"
  "HATCHET_CLIENT_NAMESPACE=${HATCHET_CLIENT_NAMESPACE:-e2e_video}"
)
if [[ -n "${DATABASE_URL:-}" ]]; then
  api_env+=("DATABASE_URL=$DATABASE_URL" "PUBSUB_DATABASE_URL=${PUBSUB_DATABASE_URL:-$DATABASE_URL}")
fi

set -m
(cd "$ROOT/apps/api" && exec env "${api_env[@]}" node --env-file="$ENV_FILE" dist/main.js) \
  >"$API_LOG" 2>&1 &
API_PID=$!
set +m
wait_for "the API" "$E2E_API_URL/health" "$API_PID" "$API_LOG"

if [[ ! -f "$E2E_SEED_FILE" ]]; then
  seeded="$E2E_SEED_FILE.new"
  E2E_SEED_FILE="$seeded" node "$ROOT/e2e/api.e2e.mjs" >"$E2E_RESULTS_DIR/seed.log" 2>&1 ||
    fail "the seed run failed, its log is $E2E_RESULTS_DIR/seed.log"
  mv "$seeded" "$E2E_SEED_FILE"
fi

(($# > 0)) || set -- node "$HERE/api-flow.mjs"
"$@" <&0 &
RUN_PID=$!
wait "$RUN_PID"
