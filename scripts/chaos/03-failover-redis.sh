#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
require_cmd kubectl curl

NAMESPACE="data-tier"

log "=== Chaos Test 03: Redis Master Failover + Graceful Degradation ==="
SENTINEL_POD="$(kubectl -n "${NAMESPACE}" get pods -l app.kubernetes.io/component=sentinel -o jsonpath='{.items[0].metadata.name}')"
MASTER_IP="$(kubectl -n "${NAMESPACE}" exec "${SENTINEL_POD}" -- redis-cli -p 26379 SENTINEL get-master-addr-by-name catalog-cache | head -n 1)"
MASTER_POD="$(kubectl -n "${NAMESPACE}" get pods -l app.kubernetes.io/component=redis -o wide | awk -v ip="${MASTER_IP}" '$6 == ip {print $1; exit}')"

log "Current Redis master: pod=${MASTER_POD} ip=${MASTER_IP} (via sentinel ${SENTINEL_POD})"

start_http_probe "/api/products/cheapest"
sleep 3

START_TS="$(date +%s)"
log "Deleting Redis master pod ${MASTER_POD}..."
kubectl -n "${NAMESPACE}" delete pod "${MASTER_POD}" --grace-period=0 --force

CODE="$(curl ${CURL_OPTS} -o /dev/null -w '%{http_code}' "${STORE_URL}/api/products/cheapest")"
log "Immediate catalog read returned HTTP ${CODE}"
[ "${CODE}" = "200" ] || { echo "Expected HTTP 200 fallback, got ${CODE}"; exit 1; }

kubectl -n "${NAMESPACE}" wait --for=condition=Ready "pod/${MASTER_POD}" --timeout=180s
NEW_MASTER_IP="$(kubectl -n "${NAMESPACE}" exec "${SENTINEL_POD}" -- redis-cli -p 26379 SENTINEL get-master-addr-by-name catalog-cache | head -n 1)"
END_TS="$(date +%s)"
RTO="$((END_TS - START_TS))"

log "Sentinel now reports Redis master IP=${NEW_MASTER_IP} (recovery=${RTO}s)"
sleep 3
stop_http_probe
log "=== Redis Failover Test PASSED (RTO=${RTO}s) ==="
