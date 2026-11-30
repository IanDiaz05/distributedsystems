#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
require_cmd kubectl curl

NAMESPACE="data-tier"
TARGET_POD="${1:-mariadb-galera-0}"

log "=== Chaos Test 01: MariaDB Galera Primary Pod Failover ==="
kubectl -n "${NAMESPACE}" get pods -l app.kubernetes.io/instance=mariadb-galera -o wide

start_http_probe "/api/products/cheapest"
sleep 3

START_TS="$(date +%s)"
curl ${CURL_OPTS} -X POST "${STORE_URL}/api/cache/clear" >/dev/null || true

log "Deleting Galera pod ${TARGET_POD}..."
kubectl -n "${NAMESPACE}" delete pod "${TARGET_POD}" --grace-period=0 --force

log "Waiting for ${TARGET_POD} to recreate and become Ready..."
kubectl -n "${NAMESPACE}" wait --for=condition=Ready "pod/${TARGET_POD}" --timeout=240s

END_TS="$(date +%s)"
RTO="$((END_TS - START_TS))"
log "Pod ${TARGET_POD} recovered in ${RTO}s"

kubectl -n "${NAMESPACE}" exec mariadb-galera-0 -c mariadb -- \
  mariadb -uroot -p"$(kubectl -n "${NAMESPACE}" get secret mariadb-secret -o jsonpath='{.data.root-password}' | base64 -d)" \
  -e "SHOW STATUS WHERE Variable_name IN ('wsrep_cluster_size','wsrep_cluster_status','wsrep_local_state_comment');"

sleep 3
stop_http_probe
log "=== Galera Failover Test PASSED (RTO=${RTO}s) ==="
