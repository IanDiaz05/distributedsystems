#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
require_cmd kubectl curl

NODE_NAME="${1:-debian}"
HOLD_SECONDS="${HOLD_SECONDS:-45}"

cleanup_node() {
  log "Restoring node '${NODE_NAME}' (uncordon)..."
  kubectl uncordon "${NODE_NAME}" >/dev/null 2>&1 || true
  stop_http_probe
}
trap 'cleanup_node' EXIT

log "=== Chaos Test 05: Simulated Disconnect of Laptop Node '${NODE_NAME}' (Class Demo) ==="
kubectl get nodes -o wide

if ! kubectl get node "${NODE_NAME}" >/dev/null 2>&1; then
  echo "ERROR: Node '${NODE_NAME}' not found in cluster" >&2
  exit 1
fi

start_http_probe "/api/products/cheapest"
sleep 3

START_TS="$(date +%s)"
log "Cordoning and draining node '${NODE_NAME}' to simulate sudden laptop disconnect..."
kubectl cordon "${NODE_NAME}"
kubectl drain "${NODE_NAME}" \
  --ignore-daemonsets \
  --delete-emptydir-data \
  --force \
  --grace-period=15 \
  --timeout=120s || log "Drain completed with warnings (expected for PDB-protected replicas); continuing check..."

log "Holding drained state for ${HOLD_SECONDS}s while verifying desktop retains quorum and serves traffic..."
EVENT_ID="class-demo-${START_TS}"
CODE_POST="$(curl ${CURL_OPTS} -o /dev/null -w '%{http_code}' \
  -X POST "${STORE_URL}/api/products/ST-001/reviews" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ${EVENT_ID}" \
  -d '{"reviewer":"ClassDemo","rating":5,"comment":"Submitted while laptop debian was disconnected"}')"
log "Async review submission during node loss returned HTTP ${CODE_POST} (expected 202)"
[ "${CODE_POST}" = "202" ] || { echo "Expected HTTP 202 while debian drained, got ${CODE_POST}"; exit 1; }

kubectl get pods -A -o wide | grep -E "store-apps|data-tier|messaging" || true
sleep "${HOLD_SECONDS}"

log "Reconnecting node '${NODE_NAME}' (uncordon)..."
kubectl uncordon "${NODE_NAME}"
kubectl wait --for=condition=Ready "node/${NODE_NAME}" --timeout=120s

kubectl -n store-apps rollout status deployment/web --timeout=180s
kubectl -n store-apps rollout status deployment/api --timeout=180s
kubectl -n store-apps rollout status deployment/worker --timeout=180s

END_TS="$(date +%s)"
TOTAL_TIME="$((END_TS - START_TS))"
curl ${CURL_OPTS} "${STORE_URL}/api/products/ST-001/reviews" | grep -q "${EVENT_ID}"

log "=== Simulated Disconnect of '${NODE_NAME}' PASSED (total=${TOTAL_TIME}s) ==="
