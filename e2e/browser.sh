#!/usr/bin/env bash
# Drives the admin and student apps in a real browser with agent-browser.
# Reads the users and course that e2e/api.e2e.mjs seeded from E2E_SEED_FILE.
set -Eeuo pipefail

API_URL="${E2E_API_URL:-http://localhost:8000}"
ADMIN_URL="${E2E_ADMIN_ORIGIN:-http://localhost:8001}"
STUDENT_URL="${E2E_STUDENT_ORIGIN:-http://localhost:8002}"
RESULTS_DIR="${E2E_RESULTS_DIR:-e2e/results}"
SEED_FILE="${E2E_SEED_FILE:-e2e/.seed.json}"
export AGENT_BROWSER_DEFAULT_TIMEOUT="${AGENT_BROWSER_DEFAULT_TIMEOUT:-30000}"

ADMIN_SESSION="e2e-admin-$$"
STUDENT_SESSION="e2e-student-$$"
CURRENT_SESSION="$ADMIN_SESSION"
CURRENT_STEP="setup"
LOG="$RESULTS_DIR/browser.log"

mkdir -p "$RESULTS_DIR"
: >"$LOG"

seed() { jq -er "$1" "$SEED_FILE"; }

OWNER_EMAIL="$(seed .owner.email)"
OWNER_PASSWORD="$(seed .owner.password)"
OWNER_FIRST_NAME="$(seed .owner.firstName)"
LEARNER_EMAIL="$(seed .learner.email)"
LEARNER_PASSWORD="$(seed .learner.password)"
COURSE_TITLE="$(seed .course.title)"
LESSON_TITLE="$(seed .course.lessonTitle)"
API_KEY="$(seed .apiKey)"
SUFFIX="$(seed .suffix)"
UI_COURSE_TITLE="UI Course $SUFFIX"
UI_MODULE_TITLE="UI Module $SUFFIX"

ab() { agent-browser --session "$CURRENT_SESSION" "$@"; }

step() {
  CURRENT_STEP="$1"
  echo "---- $CURRENT_STEP"
}

pass() {
  echo "PASS $CURRENT_STEP" | tee -a "$LOG"
}

shot() {
  ab screenshot "$RESULTS_DIR/$1.png" >/dev/null
}

on_error() {
  local code=$?
  [[ "$BASHPID" == "$$" ]] || exit "$code"
  echo "FAIL $CURRENT_STEP (exit $code)" | tee -a "$LOG"
  agent-browser --session "$CURRENT_SESSION" screenshot "$RESULTS_DIR/failure.png" >/dev/null 2>&1 || true
  agent-browser --session "$CURRENT_SESSION" get url 2>/dev/null | tee -a "$LOG" || true
  agent-browser --session "$CURRENT_SESSION" errors 2>/dev/null | tee -a "$LOG" || true
  exit "$code"
}

cleanup() {
  agent-browser --session "$ADMIN_SESSION" close >/dev/null 2>&1 || true
  agent-browser --session "$STUDENT_SESSION" close >/dev/null 2>&1 || true
}

trap on_error ERR
trap cleanup EXIT

step "the pages of both apps carry the security headers"
for url in "$ADMIN_URL/login" "$ADMIN_URL/" "$STUDENT_URL/login" "$STUDENT_URL/"; do
  headers="$(curl -sS -o /dev/null -D - "$url" | tr -d '\r')"
  grep -qix "x-frame-options: DENY" <<<"$headers"
  grep -qix "content-security-policy: frame-ancestors 'none'" <<<"$headers"
  grep -qix "x-content-type-options: nosniff" <<<"$headers"
  if grep -qi "^x-powered-by:" <<<"$headers"; then
    echo "$url names the framework"
    false
  fi
done
pass

step "admin: sign in as the seeded owner"
CURRENT_SESSION="$ADMIN_SESSION"
ab set viewport 1440 900
ab open "$ADMIN_URL/login"
ab wait --text "Sign in to manage"
ab find label "Email" fill "$OWNER_EMAIL"
ab find label "Password" fill "$OWNER_PASSWORD"
shot 01-admin-login
ab find role button click --name "Sign in" --exact
pass

step "admin: the dashboard greets the owner"
ab wait --fn "location.pathname === '/' && /^Good (morning|afternoon|evening), ${OWNER_FIRST_NAME}/.test(document.querySelector('h1')?.textContent ?? '')"
shot 02-admin-dashboard
pass

step "admin: the courses page lists the seeded course"
ab find role button click --name "Content" --exact
ab find role link click --name "Courses" --exact
ab wait --url "**/courses"
ab wait --text "$COURSE_TITLE"
shot 03-admin-courses
pass

step "admin: create a course with no category"
ab find role button click --name "New course" --exact
ab wait --text "Create a draft course"
ab find label "Title" fill "$UI_COURSE_TITLE"
shot 04-admin-new-course
ab find role button click --name "Create course" --exact
ab wait --text "Course created"
ab wait --text "$UI_COURSE_TITLE"
category="$(curl -fsS -H "x-api-key: $API_KEY" --get --data-urlencode "search=$UI_COURSE_TITLE" "$API_URL/api/courses" |
  jq -er --arg title "$UI_COURSE_TITLE" '.rows[] | select(.title == $title) | .category')"
[[ -z "$category" ]] || {
  echo "the course was saved with category \"$category\""
  false
}
shot 05-admin-course-created
pass

step "admin: open the new course and add a module"
ab find text "$UI_COURSE_TITLE" click
ab wait --url "**/courses/*/content"
ab wait --text "No modules yet"
ab find role button click --name "Add module" --exact
ab find placeholder "Module title" fill "$UI_MODULE_TITLE"
ab press Enter
ab wait --text "Module added"
ab wait --text "$UI_MODULE_TITLE"
course_id="$(curl -fsS -H "x-api-key: $API_KEY" --get --data-urlencode "search=$UI_COURSE_TITLE" "$API_URL/api/courses" |
  jq -er --arg title "$UI_COURSE_TITLE" '.rows[] | select(.title == $title) | .id')"
curl -fsS -H "x-api-key: $API_KEY" "$API_URL/api/courses/$course_id/modules" |
  jq -e --arg title "$UI_MODULE_TITLE" 'any(.[]; .title == $title)' >/dev/null
shot 06-admin-module-added
pass

step "student: sign in as the seeded learner on the app domain"
CURRENT_SESSION="$STUDENT_SESSION"
ab set viewport 1440 900
ab open "$STUDENT_URL/login"
ab wait --text "Enter your credentials to continue your courses"
ab find label "Email" fill "$LEARNER_EMAIL"
ab find label "Password" fill "$LEARNER_PASSWORD"
shot 07-student-login
ab find role button click --name "Sign in" --exact
pass

step "student: the dashboard lists the granted course"
ab wait --fn "location.pathname === '/'"
ab wait --text "$COURSE_TITLE"
shot 08-student-dashboard
pass

step "student: open the course"
ab find role link click --name "$COURSE_TITLE"
ab wait --url "**/courses/**"
ab wait --text "$LESSON_TITLE"
shot 09-student-course
pass

step "student: an id that cannot exist is not found"
long_id="$(printf 'a%.0s' {1..101})"
for path in courses downloads; do
  ab open "$STUDENT_URL/$path/$long_id"
  ab wait --text "Page not found"
done
shot 10-student-not-found
pass

step "student: a link to /session/reset leaves a working session alone"
ab open "$STUDENT_URL/session/reset"
ab wait --fn "location.pathname === '/'"
ab wait --text "$COURSE_TITLE"
pass

echo "browser checks passed" | tee -a "$LOG"
