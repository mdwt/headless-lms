#!/usr/bin/env bash
set -Eeuo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export FAKE_PORT="${FAKE_PORT:-8017}"
export FAKE_ORIGIN="http://localhost:$FAKE_PORT"
HARNESS="http://127.0.0.1:$FAKE_PORT/_harness/"
SESSION="${E2E_BROWSER_SESSION:-video-upload-$$}"
SIZE="${E2E_UPLOAD_SIZE:-20971520}"
export AGENT_BROWSER_DEFAULT_TIMEOUT="${AGENT_BROWSER_DEFAULT_TIMEOUT:-60000}"
FAKE_PID=""
CURRENT="setup"

ab() { agent-browser --session "$SESSION" "$@"; }

encode() { jq -rn --arg value "$1" '$value | @uri'; }

fail() {
  echo "FAIL $CURRENT: $1"
  exit 1
}

cleanup() {
  ab close >/dev/null 2>&1 || true
  if [[ -n "$FAKE_PID" ]]; then
    kill "$FAKE_PID" 2>/dev/null || true
    wait "$FAKE_PID" 2>/dev/null || true
  fi
}

trap 'echo "FAIL $CURRENT (exit $?)"' ERR
trap cleanup EXIT

start_fake() {
  node "$HERE/fake-providers.mjs" &
  FAKE_PID=$!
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

check_upload() {
  local provider="$1" minted key stored
  minted="$(mint "$provider")"
  key="$(jq -r .key <<<"$minted")"
  run_harness "$provider" "$minted"
  [[ "$RESULT" == "done" ]] || fail "$RESULT"
  [[ "$(jq -r .progress <<<"$PAGE")" == "1" ]] || fail "progress ended at $(jq -r .progress <<<"$PAGE")"
  stored="$(curl -fsS "$FAKE_ORIGIN/_fake/uploads/$provider/$(encode "$key")")"
  jq -e --argjson size "$SIZE" --argjson page "$PAGE" \
    '.complete and .bytes == $size and .sha256 == $page.sha256' <<<"$stored" >/dev/null ||
    fail "the page sent $SIZE bytes with SHA-256 $(jq -r .sha256 <<<"$PAGE") and the provider holds $stored"
  if [[ "$provider" == "mux" ]]; then
    local chunks expected
    chunks="$(curl -fsS "$FAKE_ORIGIN/_fake/requests?provider=mux" |
      jq '[.[] | select(.method == "PUT" and (.path | startswith("/mux/upload/")))] | length')"
    expected="$(((SIZE + 16777215) / 16777216))"
    [[ "$chunks" == "$expected" ]] || fail "expected $expected chunks and the fake received $chunks"
  fi
  echo "ok $provider: $SIZE bytes arrived unchanged"
}

check_refusal() {
  local provider="$1" other="$2" minted given own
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

start_fake
for provider in cloudflare mux bunny mediaconvert; do
  CURRENT="$provider upload"
  check_upload "$provider"
  CURRENT="$provider refusal"
  check_refusal "$provider" "${OTHER[$provider]}"
done
