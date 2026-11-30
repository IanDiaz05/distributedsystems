#!/usr/bin/env bash
set -euo pipefail

STORE_URL="${STORE_URL:-https://100.123.61.16}"
CURL_OPTS="${CURL_OPTS:--sk --max-time 4}"
PROBE_PID=""
PROBE_LOG=""

log() {
  printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

require_cmd() {
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null 2>&1 || {
      echo "ERROR: required command '$cmd' not found in PATH" >&2
      exit 1
    }
  done
}

start_http_probe() {
  local path="$1"
  PROBE_LOG="$(mktemp /tmp/store-probe.XXXXXX.log)"
  (
    while true; do
      local ts code time_total
      ts="$(date -u +%H:%M:%S)"
      read -r code time_total < <(
        curl ${CURL_OPTS} -o /dev/null -w '%{http_code} %{time_total}' "${STORE_URL}${path}" 2>/dev/null || echo "000 0"
      )
      printf '%s %s %s\n' "${ts}" "${code}" "${time_total}" >> "${PROBE_LOG}"
      sleep 1
    done
  ) &
  PROBE_PID=$!
  log "Started continuous HTTP probe on ${STORE_URL}${path} (PID ${PROBE_PID})"
}

stop_http_probe() {
  if [ -n "${PROBE_PID}" ]; then
    kill "${PROBE_PID}" 2>/dev/null || true
    wait "${PROBE_PID}" 2>/dev/null || true
    PROBE_PID=""
  fi
  if [ -n "${PROBE_LOG}" ] && [ -f "${PROBE_LOG}" ]; then
    local total ok errors avail
    total="$(wc -l < "${PROBE_LOG}" | tr -d ' ')"
    ok="$(awk '$2 ~ /^2[0-9][0-9]$/ {c++} END {print c+0}' "${PROBE_LOG}")"
    errors="$((total - ok))"
    if [ "${total}" -gt 0 ]; then
      avail="$(awk -v ok="${ok}" -v total="${total}" 'BEGIN { printf "%.2f", (ok/total)*100 }')"
    else
      avail="0.00"
    fi
    log "Probe summary: total=${total}, 2xx=${ok}, non-2xx=${errors}, availability=${avail}%"
    rm -f "${PROBE_LOG}"
    PROBE_LOG=""
  fi
}

trap 'stop_http_probe' EXIT
