#!/usr/bin/env bash
set -Eeuo pipefail

API_URL="${E2E_API_URL:-http://localhost:8000}"
ADMIN_URL="${E2E_ADMIN_ORIGIN:-http://localhost:8001}"
STUDENT_URL="${E2E_STUDENT_ORIGIN:-http://localhost:8002}"
RESULTS_DIR="${E2E_RESULTS_DIR:-e2e/results}"
SEED_FILE="${E2E_SEED_FILE:-e2e/.seed.json}"
VIDEO_FILE="${E2E_VIDEO_FILE:?set E2E_VIDEO_FILE to the video to upload}"
EXPECTED_HOST="${VIDEO_HOST:-cloudflare}"
READY_TIMEOUT_SECONDS="${E2E_READY_TIMEOUT_SECONDS:-600}"
export AGENT_BROWSER_DEFAULT_TIMEOUT="${AGENT_BROWSER_DEFAULT_TIMEOUT:-30000}"

SESSION="${E2E_BROWSER_SESSION:-video-$$}"
ADMIN_SESSION="$SESSION-admin"
STUDENT_SESSION="$SESSION-student"
CURRENT_SESSION="$ADMIN_SESSION"
CURRENT_STEP="setup"
LOG="$RESULTS_DIR/video-browser.log"

[[ -r "$VIDEO_FILE" ]] || {
  echo "E2E_VIDEO_FILE names $VIDEO_FILE, which cannot be read"
  exit 1
}
VIDEO_FILE="$(realpath "$VIDEO_FILE")"
mkdir -p "$RESULTS_DIR"
UPLOAD_DIR="$(mktemp -d)"
UPLOAD_NAME="video-lesson-$(date +%s)-$$.${VIDEO_FILE##*.}"
ln -s "$VIDEO_FILE" "$UPLOAD_DIR/$UPLOAD_NAME"
lesson_id=""
: >"$LOG"

seed() { jq -er "$1" "$SEED_FILE"; }

OWNER_EMAIL="$(seed .owner.email)"
OWNER_PASSWORD="$(seed .owner.password)"
OWNER_FIRST_NAME="$(seed .owner.firstName)"
LEARNER_EMAIL="$(seed .learner.email)"
LEARNER_PASSWORD="$(seed .learner.password)"
COURSE_ID="$(seed .course.id)"
API_KEY="$(seed .apiKey)"
LESSON_TITLE="Video lesson $(date +%s)"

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
  ab screenshot "$RESULTS_DIR/video-failure.png" >/dev/null 2>&1 || true
  ab get url 2>/dev/null | tee -a "$LOG" || true
  ab errors 2>/dev/null | tee -a "$LOG" || true
  exit "$code"
}

uploaded_video() {
  api GET "/api/assets?kind=video&search=$UPLOAD_NAME" |
    jq -c --arg name "$UPLOAD_NAME" '[.rows[] | select(.filename == $name)][0] // empty'
}

remove_leftovers() {
  local video id left
  if [[ -n "$lesson_id" ]]; then
    api DELETE "/api/activities/$lesson_id" >/dev/null || return 1
  fi
  video="$(uploaded_video)" || return 1
  [[ -n "$video" ]] || return 0
  id="$(jq -r .id <<<"$video")"
  api DELETE "/api/assets/$id" >/dev/null || return 1
  left="$(uploaded_video)" || return 1
  [[ -z "$left" ]] || return 1
  if [[ "$EXPECTED_HOST" == "mediaconvert" && -n "${FAKE_ORIGIN:-}" ]]; then
    curl -fsS "$FAKE_ORIGIN/_fake/objects?prefix=org/$(jq -r .orgId <<<"$video")/video/$id/" |
      jq -e 'length == 0' >/dev/null || return 1
  fi
}

cleanup() {
  local code=$?
  trap - ERR
  trap '' INT TERM
  set +e
  agent-browser --session "$ADMIN_SESSION" close >/dev/null 2>&1
  agent-browser --session "$STUDENT_SESSION" close >/dev/null 2>&1
  rm -rf "$UPLOAD_DIR"
  if remove_leftovers; then
    echo "the lesson and its video are deleted" | tee -a "$LOG"
  else
    echo "FAIL the lesson \"$LESSON_TITLE\" or its video $UPLOAD_NAME could not be deleted" | tee -a "$LOG"
    ((code != 0)) || code=1
  fi
  exit "$code"
}

trap on_error ERR
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

api() {
  local method="$1" path="$2"
  shift 2
  (($# == 0)) || set -- -H "content-type: application/json" "$@"
  curl -fsS -X "$method" -H "x-api-key: $API_KEY" "$@" "$API_URL$path"
}

play() {
  ab wait "video"
  ab wait --fn "document.querySelector('video').readyState >= 2"
  for _ in $(seq 10); do
    ab hover "[data-media-player]" >/dev/null 2>&1 || true
    ab click "[data-media-player] .vds-play-button" >/dev/null 2>&1 || true
    sleep 1
    [[ "$(ab eval "document.querySelector('video').paused")" == "true" ]] || return 0
  done
  ab eval "document.querySelector('[data-media-player] .vds-play-button') ? 'the play button did not start the video' : 'the player shows no play button, its stream type is ' + document.querySelector('[data-media-player]').dataset.streamType" | jq -r .
  return 1
}

pause() { ab eval "document.querySelector('video').pause()" >/dev/null; }

position() { ab eval "document.querySelector('video').currentTime"; }

progress_reports() {
  ab eval "performance.getEntriesByType('resource').filter(({ name }) => name.includes('/api/member/progress')).length"
}

played_hls() {
  local requests
  requests="$(ab network requests --json)"
  jq -e '[.. | objects | .url? | strings | split("?")[0]]
    | any(endswith(".m3u8")) and any(test("\\.(ts|m4s|mp4|m4v|m4a|aac)$"))' <<<"$requests" >/dev/null || {
    echo "the page requested no playlist or no segment"
    false
  }
}

upload_state() {
  ab eval "(() => {
    const text = document.querySelector('[data-slate-editor=true]').innerText;
    if (document.querySelector('[data-media-player]')) return 'ready';
    return /Couldn.t upload[^]*/.exec(text)?.[0] ?? (text.includes('Processing') ? 'processing' : 'uploading');
  })()" | jq -r .
}

wait_for_upload() {
  local wanted="$1" deadline=$((SECONDS + READY_TIMEOUT_SECONDS)) state=""
  while ((SECONDS < deadline)); do
    state="$(upload_state)"
    case "$state" in
      "$wanted") return 0 ;;
      ready)
        echo "the video was ready before the page showed it processing"
        return 1
        ;;
      uploading | processing) sleep 0.5 ;;
      *)
        echo "$state"
        return 1
        ;;
    esac
  done
  echo "after $READY_TIMEOUT_SECONDS s the video is still $state"
  return 1
}

step "student: sign in"
CURRENT_SESSION="$STUDENT_SESSION"
ab set viewport 1440 900
ab open "$STUDENT_URL/login"
ab wait --text "Enter your credentials to continue your courses"
ab find label "Email" fill "$LEARNER_EMAIL"
ab find label "Password" fill "$LEARNER_PASSWORD"
ab find role button click --name "Sign in" --exact
ab wait --fn "location.pathname === '/'"
CURRENT_SESSION="$ADMIN_SESSION"
pass

step "admin: sign in as the seeded owner"
ab set viewport 1440 900
ab open "$ADMIN_URL/login"
ab wait --text "Sign in to manage"
ab find label "Email" fill "$OWNER_EMAIL"
ab find label "Password" fill "$OWNER_PASSWORD"
ab find role button click --name "Sign in" --exact
ab wait --fn "location.pathname === '/' && /^Good (morning|afternoon|evening), ${OWNER_FIRST_NAME}/.test(document.querySelector('h1')?.textContent ?? '')"
shot video-01-admin
pass

step "admin: open a lesson in the builder"
module_id="$(api GET "/api/courses/$COURSE_ID/modules" | jq -er '.[0].id')"
lesson_id="$(api POST "/api/modules/$module_id/activities" \
  -d "$(jq -n --arg title "$LESSON_TITLE" '{settings: {title: $title, published: true}}')" |
  jq -er --arg title "$LESSON_TITLE" '.[].activities[] | select(.title == $title) | .id')"
ab open "$ADMIN_URL/courses/$COURSE_ID/content/$lesson_id?panel=blocks"
ab wait "[data-slate-editor=true]"
shot video-02-builder
pass

step "admin: the handles of a block show beside it"
ab hover "[data-slate-editor=true] .slate-blockWrapper"
ab eval "(() => {
  const strip = document.querySelector('[data-slate-editor=true] .slate-gutterLeft');
  return JSON.stringify({
    canHover: matchMedia('(hover: hover)').matches,
    width: innerWidth,
    opacity: getComputedStyle(strip).opacity,
    handles: [...strip.querySelectorAll('button')].map((button) => {
      const { left, top, width, height } = button.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      return [button.getAttribute('aria-label'), left, top, width, height, hit?.outerHTML.slice(0, 120)];
    }),
  });
})()"
ab wait --fn "(() => {
  const strip = document.querySelector('[data-slate-editor=true] .slate-gutterLeft');
  const isShown = getComputedStyle(strip).opacity === '1';
  return (isShown || !matchMedia('(hover: hover)').matches) && ['Drag', 'Add'].every((label) => {
    const button = strip.querySelector('[aria-label^=' + label + ']');
    const { left, top, width, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
})()"
shot video-02-block-handles
pass

step "admin: drop the video in and see it processing"
ab eval "(() => {
  const input = document.createElement('input');
  input.type = 'file';
  input.id = 'e2e-video-file';
  document.body.append(input);
})()" >/dev/null
ab upload "#e2e-video-file" "$UPLOAD_DIR/$UPLOAD_NAME"
ab eval "(() => {
  const input = document.querySelector('#e2e-video-file');
  const editor = document.querySelector('[data-slate-editor=true]');
  const block = editor.querySelector('[data-slate-node=element]') ?? editor;
  const { left, top, width, height } = block.getBoundingClientRect();
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(input.files[0]);
  const at = { bubbles: true, cancelable: true, clientX: left + width / 2, clientY: top + height / 2 };
  for (const type of ['dragenter', 'dragover', 'drop']) {
    block.dispatchEvent(new DragEvent(type, { ...at, dataTransfer }));
  }
  input.remove();
})()" >/dev/null
wait_for_upload processing
shot video-03-processing
pass

step "admin: $EXPECTED_HOST holds the video"
video="$(uploaded_video)"
jq -e --arg host "$EXPECTED_HOST" '.host == $host' <<<"$video" >/dev/null || {
  echo "the video is on $(jq -r .host <<<"$video"), set VIDEO_HOST to the provider you test"
  false
}
pass

step "admin: save the lesson while the video is processing"
ab find role button click --name "Save" --exact
ab wait --text "Saved"
api GET "/api/activities/$lesson_id" |
  jq -e --arg id "$(jq -r .id <<<"$video")" '.files | map([.assetId, .status, .url]) == [[$id, "processing", null]]' >/dev/null || {
  echo "the saved lesson does not list the video as processing"
  false
}
shot video-04-saved
pass

step "student: the lesson says that the video is still processing"
CURRENT_SESSION="$STUDENT_SESSION"
ab open "$STUDENT_URL/courses/$COURSE_ID?activity=$lesson_id"
ab wait --text "$LESSON_TITLE"
ab wait --text "This video is still processing."
shot video-05-student-processing
CURRENT_SESSION="$ADMIN_SESSION"
pass

step "admin: the block plays once the video is ready, and there is nothing to save"
wait_for_upload ready
play
ab wait --fn "document.querySelector('video').currentTime > 2"
played_hls
pause
ab wait --fn "[...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Save')?.disabled === true"
shot video-06-admin-plays
pass

step "student: the lesson has the video after a reload"
CURRENT_SESSION="$STUDENT_SESSION"
ab reload
ab wait --text "$LESSON_TITLE"
ab wait "[data-media-player]"
shot video-07-student-lesson
pass

step "student: the video plays"
play
ab wait --fn "document.querySelector('video').currentTime > 4"
played_hls
shot video-08-student-plays
pass

step "student: playback resumes after a reload"
reported="$(progress_reports)"
pause
stopped_at="$(position)"
ab wait --fn "performance.getEntriesByType('resource').filter(({ name }) => name.includes('/api/member/progress')).length > $reported"
ab reload
ab wait "video"
ab wait --fn "Math.abs(document.querySelector('video').currentTime - $stopped_at) < 1"
shot video-09-student-reloaded
play
ab wait --fn "document.querySelector('video').currentTime > $stopped_at + 1"
shot video-10-student-resumed
pass

echo "ok $LESSON_TITLE" | tee -a "$LOG"
