#!/usr/bin/env bash
set -Eeuo pipefail

MODE="${1:-}"
case "$MODE" in
  open | disabled) ;;
  *)
    echo "usage: bash e2e/sign-up.sh <open|disabled>"
    exit 2
    ;;
esac

API_URL="${E2E_API_URL:-http://localhost:8000}"
ADMIN_URL="${E2E_ADMIN_ORIGIN:-http://localhost:8001}"
RESULTS_DIR="${E2E_RESULTS_DIR:-e2e/results}"
SEED_FILE="${E2E_SEED_FILE:-e2e/.seed.json}"
EMAIL_DIR="${EMAIL_SINK_DIR:?set EMAIL_SINK_DIR to the folder the API writes emails to}"
export AGENT_BROWSER_DEFAULT_TIMEOUT="${AGENT_BROWSER_DEFAULT_TIMEOUT:-30000}"

SESSION="e2e-sign-up-$MODE-$$"
CURRENT_STEP="setup"
LOG="$RESULTS_DIR/sign-up-$MODE.log"
PASSWORD="sign-up-e2e-password"

mkdir -p "$RESULTS_DIR"
: >"$LOG"

seed() { jq -er "$1" "$SEED_FILE"; }

API_KEY="$(seed .apiKey)"
SUFFIX="$(seed .suffix)"
NEWCOMER_EMAIL="newcomer-$SUFFIX@example.com"
INVITED_EMAIL="invited-$SUFFIX@example.com"

ab() { agent-browser --session "$SESSION" "$@"; }

step() {
  CURRENT_STEP="$MODE: $1"
  echo "---- $CURRENT_STEP"
}

pass() {
  echo "PASS $CURRENT_STEP" | tee -a "$LOG"
}

shot() {
  ab screenshot "$RESULTS_DIR/sign-up-$MODE-$1.png" >/dev/null
}

on_error() {
  local code=$?
  [[ "$BASHPID" == "$$" ]] || exit "$code"
  echo "FAIL $CURRENT_STEP (exit $code)" | tee -a "$LOG"
  shot failure || true
  ab get url 2>/dev/null | tee -a "$LOG" || true
  ab errors 2>/dev/null | tee -a "$LOG" || true
  exit "$code"
}

trap on_error ERR
trap 'ab close >/dev/null 2>&1 || true' EXIT

invite_token() {
  local file
  for _ in $(seq 30); do
    for file in "$EMAIL_DIR"/*.json; do
      if jq -e --arg to "$INVITED_EMAIL" '(.to | tostring | ascii_downcase) == $to' "$file" >/dev/null 2>&1; then
        jq -r '"\(.text // "")\n\(.html // "")"' "$file" | grep -oE '[?&]token=[A-Za-z0-9_-]+' | head -n 1 | cut -d= -f2
        return 0
      fi
    done
    sleep 1
  done
  echo "no invite email for $INVITED_EMAIL" >&2
  return 1
}

if [[ "$MODE" == open ]]; then
  step "the API says sign-up is open"
  curl -fsS "$API_URL/api/installation" | jq -e '.signUpDisabled == false' >/dev/null
  pass

  step "the sign-in page links to sign-up"
  ab set viewport 1440 900
  ab open "$ADMIN_URL/login"
  ab wait --text "Sign in to manage"
  shot 01-login
  ab find role link click --name "Create an account" --exact
  ab wait --text "Create your account"
  pass

  step "a newcomer signs up and is offered to create an organization"
  ab find label "Your name" fill "Alex Newcomer"
  ab find label "Email" fill "$NEWCOMER_EMAIL"
  ab find label "Password" fill "$PASSWORD"
  shot 02-sign-up
  ab find role button click --name "Create account" --exact
  ab wait --url "**/onboarding/create-organization"
  ab wait --text "Create your organization"
  ab wait --fn "document.querySelector('#org-name') !== null"
  shot 03-create-organization
  pass

  echo "sign-up checks passed with sign-up open" | tee -a "$LOG"
  exit 0
fi

step "the API says sign-up is disabled"
curl -fsS "$API_URL/api/installation" | jq -e '.signUpDisabled == true' >/dev/null
pass

step "the sign-in page has no link to sign-up"
ab set viewport 1440 900
ab open "$ADMIN_URL/login"
ab wait --text "Sign in to manage"
ab wait --fn "document.querySelector('a[href=\"/signup\"]') === null && !document.body.innerText.includes('Create an account')"
shot 01-login
pass

step "the sign-up page says sign-up is by invitation and has no form"
ab open "$ADMIN_URL/signup"
ab wait --text "Sign-up is by invitation"
ab wait --fn "document.querySelector('form, input') === null"
shot 02-sign-up
pass

step "a person with no organization is told to ask for an invite"
ab open "$ADMIN_URL/login"
ab wait --text "Sign in to manage"
ab find label "Email" fill "$NEWCOMER_EMAIL"
ab find label "Password" fill "$PASSWORD"
ab find role button click --name "Sign in" --exact
ab wait --url "**/onboarding/create-organization"
ab wait --text "in an organization yet"
ab wait --text "$NEWCOMER_EMAIL"
ab wait --fn "document.querySelector('form, input') === null"
shot 03-create-organization
ab close >/dev/null
pass

step "an invited person still signs up from the invite link"
curl -fsS -X POST -H "x-api-key: $API_KEY" -H "content-type: application/json" \
  -d "$(jq -n --arg email "$INVITED_EMAIL" '{email: $email, roleKey: "admin", sendEmail: true}')" \
  "$API_URL/api/organizations/invites" >/dev/null
token="$(invite_token)"
ab set viewport 1440 900
ab open "$ADMIN_URL/invite?token=$token"
ab wait --text "Join the team"
ab find label "Your name" fill "Jamie Invited"
ab find label "Password" fill "$PASSWORD"
shot 04-invite
ab find role button click --name "Create account" --exact
ab wait --fn "location.pathname === '/' && /^Good (morning|afternoon|evening), Jamie/.test(document.querySelector('h1')?.textContent ?? '')"
shot 05-invited-dashboard
pass

step "the used invite link leads on, signed in and signed out"
ab open "$ADMIN_URL/invite?token=$token"
ab wait --text "Go to overview"
ab close >/dev/null
ab open "$ADMIN_URL/invite?token=$token"
ab wait --fn "document.querySelector('a[href=\"/login\"]') !== null"
shot 06-used-invite
pass

echo "sign-up checks passed with sign-up disabled" | tee -a "$LOG"
