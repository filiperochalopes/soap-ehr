#!/bin/sh
# Nightly OMOP job, run on the Docker host (the app container has no Docker socket and no part in this).
#
#   scripts/omop-nightly.sh run     plan -> (NER up only if there is text to protect) -> run -> verify -> NER down
#   scripts/omop-nightly.sh check   is the published snapshot fresh enough? (exit 0 ok, 1 late, 2 stale)
#
# Everything printed or logged here is a fixed token or a number; the ETL reports it relays are counts and labels by
# contract, and the NER container's own log is never read. See docs/omop.md ("Nightly job") for the schedule and
# the recovery procedures.
#
# Exit codes of `run`: 0 ok | 1 usage | 10 plan failed | 11 NER not healthy in time | 12 ETL run failed |
#   13 verify failed | 14 run exceeded its time limit | 15 the NER this job started could not be stopped |
#   20 another run is active | 30 interrupted
set -eu

cd "$(dirname "$0")/.."

STATE_DIR=${OMOP_NIGHTLY_STATE_DIR:-data/omop-nightly}
COMPOSE_ARGS=${OMOP_COMPOSE_ARGS:--f compose.yml}
NER_HEALTH_TIMEOUT=${OMOP_NER_HEALTH_TIMEOUT:-180}
RUN_TIMEOUT=${OMOP_RUN_TIMEOUT:-3600}
LATE_AFTER_HOURS=${OMOP_LATE_AFTER_HOURS:-26}
STALE_AFTER_HOURS=${OMOP_STALE_AFTER_HOURS:-50}

ETL_SERVICE=soap-ehr-etl
NER_SERVICE=soap-ehr-ner
JOB_CONTAINER=soap-ehr-etl-job

LOCK_DIR="$STATE_DIR/lock"
STATUS_FILE="$STATE_DIR/status"
LOG_FILE="$STATE_DIR/log.jsonl"

ner_owned=0
lock_held=0
child=""
watchdog=""
samplers=""
run_id=$$

compose() {
  # COMPOSE_ARGS is deliberately split into words
  # shellcheck disable=SC2086
  docker compose $COMPOSE_ARGS --profile etl --profile ner --progress quiet "$@"
}

now() { date +%s; }

# event <name> [key=value ...]: one JSON line, to the log and to stdout. Values are fixed tokens or numbers only.
event() {
  line="{\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"event\":\"$1\""
  shift
  for pair in "$@"; do
    key=${pair%%=*}
    value=${pair#*=}
    case $value in
      '' | *[!0-9]*) line="$line,\"$key\":\"$value\"" ;;
      *) line="$line,\"$key\":$value" ;;
    esac
  done
  printf '%s}\n' "$line" | tee -a "$LOG_FILE"
}

# set_status <key> <value>: rewrite one key of the status file atomically
set_status() {
  tmp="$STATUS_FILE.$run_id"
  { grep -v "^$1=" "$STATUS_FILE" 2>/dev/null || true; printf '%s=%s\n' "$1" "$2"; } > "$tmp"
  mv "$tmp" "$STATUS_FILE"
}

get_status() {
  sed -n "s/^$1=//p" "$STATUS_FILE" 2>/dev/null | tail -n 1
}

acquire_lock() {
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" > "$LOCK_DIR/pid"
    lock_held=1
    return 0
  fi
  holder=$(cat "$LOCK_DIR/pid" 2>/dev/null || true)
  if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
    return 1
  fi
  # the previous run died without releasing it. The advisory lock inside the database died with its connection, so
  # taking over is safe; it is the database lock, not this one, that guarantees a single publication.
  rm -rf "$LOCK_DIR"
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" > "$LOCK_DIR/pid"
    lock_held=1
    event lock_recovered
    return 0
  fi
  return 1
}

# Stops the NER and proves it: a container that is still running afterwards is reported, never assumed gone, and the
# "started by this job" mark stays so that the next run retries.
stop_ner() {
  compose stop -t 10 "$NER_SERVICE" > /dev/null 2>&1 || true
  compose rm -f "$NER_SERVICE" > /dev/null 2>&1 || true
  if [ -n "$(compose ps --status running -q "$NER_SERVICE" 2> /dev/null)" ]; then
    event ner_stop_failed
    return 1
  fi
  ner_owned=0
  set_status ner_started_by_job 0
}

stop_samplers() {
  for pid in $samplers; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  samplers=""
}

cleanup() {
  code=$?
  trap - EXIT INT TERM HUP
  stop_samplers
  if [ -n "$watchdog" ]; then
    kill "$watchdog" 2>/dev/null || true
  fi
  stop_failed=0
  if [ "$ner_owned" = 1 ]; then
    stop_ner || stop_failed=1 # only the instance this job started
  fi
  if [ "$lock_held" = 1 ]; then
    rm -rf "$LOCK_DIR"
  fi
  if [ "$stop_failed" = 1 ] && [ "$code" -eq 0 ]; then
    code=15
  fi
  exit "$code"
}

on_signal() {
  trap - INT TERM HUP
  docker rm -f "$JOB_CONTAINER" > /dev/null 2>&1 || true
  if [ -n "$child" ]; then
    kill "$child" 2>/dev/null || true
  fi
  set_status last_attempt_result interrupted
  event finished result=interrupted
  exit 30
}

# fail <phase> <exit code>
fail() {
  set_status last_attempt_result "failed_$1"
  event finished result="failed_$1"
  exit "$2"
}

# Peak memory (MiB) of a container, sampled until killed. start_sampler <container> <file>
start_sampler() {
  (
    peak=0
    while :; do
      sample=$(docker stats --no-stream --format '{{.MemUsage}}' "$1" 2> /dev/null | awk '{
        v = $1; u = v; gsub(/[0-9.]/, "", u); n = v; gsub(/[A-Za-z]/, "", n)
        if (u == "GiB") n *= 1024; else if (u == "KiB" || u == "kB") n /= 1024; else if (u == "B") n /= 1048576
        else if (u == "GB") n *= 953.67; else if (u == "MB") n *= 0.95367
        printf "%d", n }' || true)
      if [ -n "$sample" ] && [ "$sample" -gt "$peak" ]; then
        peak=$sample
        echo "$peak" > "$2"
      fi
      sleep 1
    done
  ) &
  samplers="$samplers $!"
}

# etl <time limit> <output file> <command>: one ETL command in the job container, bounded in time. Returns 124 on timeout.
etl() {
  limit=$1
  out=$2
  shift 2
  docker rm -f "$JOB_CONTAINER" > /dev/null 2>&1 || true
  rm -f "$STATE_DIR/timeout.$run_id"
  compose run --rm -T --name "$JOB_CONTAINER" "$ETL_SERVICE" "$@" > "$out" &
  child=$!
  (
    elapsed=0
    while [ "$elapsed" -lt "$limit" ]; do
      sleep 1
      elapsed=$((elapsed + 1))
    done
    : > "$STATE_DIR/timeout.$run_id"
    docker rm -f "$JOB_CONTAINER" > /dev/null 2>&1 || true
  ) &
  watchdog=$!
  code=0
  wait "$child" || code=$?
  kill "$watchdog" 2> /dev/null || true
  wait "$watchdog" 2> /dev/null || true
  watchdog=""
  child=""
  if [ -e "$STATE_DIR/timeout.$run_id" ]; then
    rm -f "$STATE_DIR/timeout.$run_id"
    return 124
  fi
  return "$code"
}

cmd_run() {
  if ! acquire_lock; then
    event skipped reason=already_running
    exit 20
  fi
  trap cleanup EXIT
  trap on_signal INT TERM HUP

  started=$(now)
  set_status last_attempt_epoch "$started"
  set_status last_attempt_result running
  event started

  if [ "$(get_status ner_started_by_job)" = 1 ]; then
    # a previous run was killed before it could stop the service it had started
    if stop_ner; then
      event orphan_ner_stopped
    fi
  fi

  step=$(now)
  if ! etl 600 "$STATE_DIR/last-plan.json" plan; then
    fail plan 10
  fi
  to_protect=$(sed -n 's/.*"notesToProtect": *\([0-9][0-9]*\).*/\1/p' "$STATE_DIR/last-plan.json" | head -n 1)
  if [ -z "$to_protect" ]; then
    fail plan 10
  fi
  event plan_done seconds=$(($(now) - step)) notes_to_protect="$to_protect"

  ner_state=not_needed
  ner_ready_seconds=0
  if [ "$to_protect" -gt 0 ]; then
    if [ -n "$(compose ps --status running -q "$NER_SERVICE" 2> /dev/null)" ]; then
      ner_state=already_running # someone else's instance: used, never stopped
    else
      ner_state=started
      ner_owned=1
      set_status ner_started_by_job 1
      step=$(now)
      if ! compose up -d --wait --wait-timeout "$NER_HEALTH_TIMEOUT" "$NER_SERVICE" > /dev/null 2>&1; then
        fail ner_health 11
      fi
      ner_ready_seconds=$(($(now) - step))
    fi
    rm -f "$STATE_DIR/ner-peak-mib"
    start_sampler "$NER_SERVICE" "$STATE_DIR/ner-peak-mib"
  fi
  rm -f "$STATE_DIR/etl-peak-mib"
  start_sampler "$JOB_CONTAINER" "$STATE_DIR/etl-peak-mib"

  step=$(now)
  code=0
  etl "$RUN_TIMEOUT" "$STATE_DIR/last-run.json" run || code=$?
  run_seconds=$(($(now) - step))
  if [ "$code" -eq 124 ]; then
    fail run_timeout 14
  elif [ "$code" -ne 0 ]; then
    fail run 12
  fi

  step=$(now)
  if ! etl 600 "$STATE_DIR/last-verify.json" verify; then
    fail verify 13
  fi
  verify_seconds=$(($(now) - step))
  stop_samplers

  finished=$(now)
  set_status last_success_epoch "$finished"
  set_status last_attempt_result ok
  event finished result=ok seconds=$((finished - started)) run_seconds="$run_seconds" verify_seconds="$verify_seconds" \
    ner="$ner_state" ner_ready_seconds="$ner_ready_seconds" notes_to_protect="$to_protect" \
    ner_peak_mib="$(cat "$STATE_DIR/ner-peak-mib" 2> /dev/null || echo unknown)" etl_peak_mib="$(cat "$STATE_DIR/etl-peak-mib" 2> /dev/null || echo unknown)"
}

cmd_check() {
  last=$(get_status last_success_epoch)
  if [ -z "$last" ]; then
    echo "stale never_succeeded"
    exit 2
  fi
  age_hours=$((($(now) - last) / 3600))
  if [ "$age_hours" -ge "$STALE_AFTER_HOURS" ]; then
    echo "stale age_hours=$age_hours"
    exit 2
  fi
  if [ "$age_hours" -ge "$LATE_AFTER_HOURS" ]; then
    echo "late age_hours=$age_hours"
    exit 1
  fi
  echo "ok age_hours=$age_hours"
}

mkdir -p "$STATE_DIR"
case "${1:-}" in
  run) [ "$#" -eq 1 ] || { echo "usage: $0 run|check" >&2; exit 1; }; cmd_run ;;
  check) [ "$#" -eq 1 ] || { echo "usage: $0 run|check" >&2; exit 1; }; cmd_check ;;
  *) echo "usage: $0 run|check" >&2; exit 1 ;;
esac
