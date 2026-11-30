#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
require_cmd kubectl curl

NAMESPACE="messaging"
TARGET_POD="${1:-store-rabbitmq-server-2}"

log "=== Chaos Test 04: RabbitMQ Quorum Node Failover ==="
kubectl -n "${NAMESPACE}" get pods -l app.kubernetes.io/name=store-rabbitmq -o wide

start_http_probe "/api/health"
sleep 2

START_TS="$(date +%s)"
log "Deleting RabbitMQ pod ${TARGET_POD}..."
kubectl -n "${NAMESPACE}" delete pod "${TARGET_POD}" --grace-period=0 --force

EVENT_ID="chaos-rmq-${START_TS}"
log "Publishing review while 1 of 3 RabbitMQ nodes is down (quorum 2/3 retained)..."
HTTP_CODE="$(curl ${CURL_OPTS} -o /dev/null -w '%{http_code}' \
  -X POST "${STORE_URL}/api/products/ST-001/reviews" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ${EVENT_ID}" \
  -d '{"reviewer":"RabbitChaos","rating":5,"comment":"Quorum queue survived pod loss"}')"
log "POST /api/products/ST-001/reviews returned HTTP ${HTTP_CODE}"
[ "${HTTP_CODE}" = "202" ] || { echo "Expected HTTP 202 under 2/3 quorum, got ${HTTP_CODE}"; exit 1; }

kubectl -n "${NAMESPACE}" wait --for=condition=Ready "pod/${TARGET_POD}" --timeout=240s
END_TS="$(date +%s)"
RTO="$((END_TS - START_TS))"

kubectl -n "${NAMESPACE}" exec store-rabbitmq-server-0 -- rabbitmqctl cluster_status

stop_http_probe
log "=== RabbitMQ Quorum Failover Test PASSED (RTO=${RTO}s) ==="
