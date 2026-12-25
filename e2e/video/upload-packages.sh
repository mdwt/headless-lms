#!/usr/bin/env bash
set -Eeuo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export FAKE_PORT="${FAKE_PORT:-8017}"
export FAKE_ORIGIN="http://localhost:$FAKE_PORT"
HARNESS="http://127.0.0.1:$FAKE_PORT/_harness/"
SESSION="${E2E_BROWSER_SESSION:-video-upload-$$}"
SIZE=""
export AGENT_BROWSER_DEFAULT_TIMEOUT="${AGENT_BROWSER_DEFAULT_TIMEOUT:-60000}"
FAKE_PID=""
STORED=""
CURRENT="setup"

ab() { agent-browser --session "$SESSION" "$@"; }

encode() { jq -rn --arg value "$1" '$value | @uri'; }

fail() {
  echo "FAIL $CURRENT: $1"
  exit 1
}

cleanup() {
  local code=$?
  trap - ERR
  trap '' INT TERM
  ab close >/dev/null 2>&1 || true
  if [[ -n "$STORED" ]] &&
    ! curl -fsS -X DELETE "$FAKE_ORIGIN/_fake/objects?prefix=$STORED" >/dev/null; then
    echo "FAIL cleanup: $STORED is still in the bucket"
    ((code != 0)) || code=1
  fi
  if [[ -n "$FAKE_PID" ]]; then
    kill "$FAKE_PID" 2>/dev/null || true
    wait "$FAKE_PID" 2>/dev/null || true
  fi
  exit "$code"
}

trap 'echo "FAIL $CURRENT (exit $?)"' ERR
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_fake() {
  set -m
  node "$HERE/fake-providers.mjs" &
  FAKE_PID=$!
  set +m
  for _ in $(seq 100); do
    kill -0 "$FAKE_PID" 2>/dev/null || fail "the fake did not start on port $FAKE_PORT"
    ! curl -fsS "$FAKE_ORIGIN/_fake/requests" >/dev/null 2>&1 || return 0
    sleep 0.1
  done
  fail "the fake did not answer on $FAKE_ORIGIN"
}

mint() { node "$HERE/mint-ticket.mjs" "$1" "$SIZE"; }

run_harness() {
  ab open "$HARNESS?package=$1&size=$SIZE&ticket=$(encode "$(jq -c .ticket <<<"$2")")" >/dev/null
  ab wait --fn "document.body.dataset.result !== undefined" >/dev/null
  PAGE="$(ab eval "({ ...document.body.dataset })")"
  RESULT="$(jq -r .result <<<"$PAGE")"
}

control() {
  curl -fsS -H "content-type: application/json" -d "$2" "$FAKE_ORIGIN/_fake/$1" >/dev/null ||
    fail "the fake refused $1"
}

sent_for() {
  curl -fsS "$FAKE_ORIGIN/_fake/requests?provider=$1" |
    jq -r --arg key "$2" '.[]
      | select(.key == $key and .method != "OPTIONS" and .headers.origin != null)
      | "\(.method) \(.headers["content-range"] // .headers["upload-offset"] // "-") \(.status // "cut off")"'
}

check_arrived() {
  local provider="$1" key="$2" stored
  [[ "$RESULT" == "done" ]] || fail "$RESULT"
  [[ "$(jq -r .progress <<<"$PAGE")" == "1" ]] || fail "progress ended at $(jq -r .progress <<<"$PAGE")"
  stored="$(curl -fsS "$FAKE_ORIGIN/_fake/uploads/$provider/$(encode "$key")")"
  jq -e --argjson size "$SIZE" --argjson page "$PAGE" \
    '.complete and .bytes == $size and .sha256 == $page.sha256' <<<"$stored" >/dev/null ||
    fail "the page sent $SIZE bytes with SHA-256 $(jq -r .sha256 <<<"$PAGE") and the provider holds $stored"
}

check_upload() {
  local provider="$1" chunk="${CHUNK[$1]}" minted key chunks expected
  SIZE="${E2E_UPLOAD_SIZE:-${UPLOAD_SIZE[$provider]}}"
  minted="$(mint "$provider")"
  key="$(jq -r .key <<<"$minted")"
  [[ "$provider" != "mediaconvert" ]] || STORED="${key%/*}/"
  run_harness "$provider" "$minted"
  check_arrived "$provider" "$key"
  if [[ -n "$chunk" ]]; then
    chunks="$(sent_for "$provider" "$key" | grep -cE '^(PUT|PATCH) ')"
    expected="$(((SIZE + chunk - 1) / chunk))"
    [[ "$chunks" == "$expected" ]] || fail "expected $expected chunks and the fake received $chunks"
  fi
  echo "ok $provider: $SIZE bytes arrived unchanged"
}

check_resume() {
  local provider="$1" minted key sent
  SIZE="${RESUME_SIZE[$provider]}"
  minted="$(mint "$provider")"
  key="$(jq -r .key <<<"$minted")"
  control faults "$(jq -n --arg provider "$provider" --arg key "$key" --arg chunks "${FAULTS[$provider]}" \
    '{provider: $provider, key: $key, chunks: ($chunks | split(" "))}')"
  run_harness "$provider" "$minted"
  check_arrived "$provider" "$key"
  sent="$(sent_for "$provider" "$key")"
  [[ "$sent" == "${RESUMED[$provider]}" ]] ||
    fail "$(diff <(echo "${RESUMED[$provider]}") <(echo "$sent"))"
  echo "ok $provider: $SIZE bytes arrived unchanged after: ${FAULTS[$provider]}"
}

check_hidden_range() {
  local faults="$1" expected="$2" minted key sent
  SIZE="${RESUME_SIZE[mux]}"
  minted="$(mint mux)"
  key="$(jq -r .key <<<"$minted")"
  control hideRange "$(jq -n --arg key "$key" '{provider: "mux", key: $key}')"
  control faults "$(jq -n --arg key "$key" --arg chunks "$faults" \
    '{provider: "mux", key: $key, chunks: ($chunks | split(" "))}')"
  run_harness mux "$minted"
  check_arrived mux "$key"
  sent="$(sent_for mux "$key")"
  [[ "$sent" == "$expected" ]] || fail "$(diff <(echo "$expected") <(echo "$sent"))"
  echo "ok mux: $SIZE bytes arrived unchanged with a Range the page cannot read after: $faults"
}

check_refusal() {
  local provider="$1" other="$2" minted given own
  SIZE=20971520
  minted="$(mint "$other")"
  given="$(jq -r .ticket.protocol <<<"$minted")"
  own="${PROTOCOL[$provider]}"
  run_harness "$provider" "$minted"
  [[ "$RESULT" == *"\"$own\""* && "$RESULT" == *"\"$given\""* ]] ||
    fail "expected a refusal that names \"$own\" and \"$given\", got: $RESULT"
  echo "ok $provider: refused a \"$given\" ticket of $other"
}

declare -A PROTOCOL=([cloudflare]=tus [mux]=chunked-put [bunny]=tus [mediaconvert]=put)
declare -A OTHER=([cloudflare]=mux [mux]=bunny [bunny]=mediaconvert [mediaconvert]=cloudflare)
declare -A CHUNK=([cloudflare]=52428800 [mux]=16777216 [bunny]="" [mediaconvert]="")
declare -A UPLOAD_SIZE=([cloudflare]=125829120 [mux]=20971520 [bunny]=20971520 [mediaconvert]=20971520)
declare -A RESUME_SIZE=([cloudflare]=125829120 [mux]=50331648 [bunny]=20971520)
declare -A FAULTS=(
  [cloudflare]="half none refuse"
  [mux]="none half drop refuse"
  [bunny]="half refuse"
)
declare -A RESUMED=(
  [cloudflare]="HEAD - 200
PATCH 0 cut off
HEAD - 200
PATCH 26214400 204
PATCH 78643200 503
HEAD - 200
PATCH 78643200 204"
  [mux]="PUT bytes 0-16777215/50331648 308
PUT bytes 16777216-33554431/50331648 308
PUT bytes 25165824-41943039/50331648 cut off
PUT bytes */50331648 308
PUT bytes 25165824-41943039/50331648 503
PUT bytes */50331648 308
PUT bytes 25165824-41943039/50331648 308
PUT bytes 41943040-50331647/50331648 200"
  [bunny]="POST - 201
PATCH 0 cut off
HEAD - 200
PATCH 10485760 503
HEAD - 200
PATCH 10485760 204"
)
HIDDEN="PUT bytes 0-16777215/50331648 308
PUT bytes 16777216-33554431/50331648 308
PUT bytes 33554432-50331647/50331648 200"
HIDDEN_AFTER_FAILURE="PUT bytes 0-16777215/50331648 308
PUT bytes 16777216-33554431/50331648 503
PUT bytes */50331648 308
$HIDDEN"

start_fake
for provider in cloudflare mux bunny mediaconvert; do
  CURRENT="$provider upload"
  check_upload "$provider"
  if [[ -n "${FAULTS[$provider]:-}" ]]; then
    CURRENT="$provider resume"
    check_resume "$provider"
  fi
  if [[ "$provider" == "mux" ]]; then
    CURRENT="mux hidden Range"
    check_hidden_range "none" "$HIDDEN"
    check_hidden_range "none refuse" "$HIDDEN_AFTER_FAILURE"
  fi
  CURRENT="$provider refusal"
  check_refusal "$provider" "${OTHER[$provider]}"
done
