#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
require_cmd kubectl curl

NAMESPACE="data-tier"

log "=== Chaos Test 02: MongoDB ReplicaSet Primary Failover + Async Review Queue ==="
MONGO_ROOT_PASS="$(kubectl -n "${NAMESPACE}" get secret mongodb-secret -o jsonpath='{.data.root-password}' | base64 -d)"

find_primary() {
  for pod in store-rs-0 store-rs-1 store-rs-2; do
    if kubectl -n "${NAMESPACE}" exec "${pod}" -c mongod -- \
      mongosh --quiet -u store_admin -p "${MONGO_ROOT_PASS}" --authenticationDatabase admin \
      --eval 'quit(db.hello().isWritablePrimary ? 0 : 1)' >/dev/null 2>&1; then
      echo "${pod}"
      return 0
    fi
  done
  return 1
}

PRIMARY_POD="$(find_primary)"
log "Detected MongoDB PRIMARY pod: ${PRIMARY_POD}"

start_http_probe "/api/products/ST-001/reviews"
sleep 2

START_TS="$(date +%s)"
log "Deleting MongoDB PRIMARY pod ${PRIMARY_POD}..."
kubectl -n "${NAMESPACE}" delete pod "${PRIMARY_POD}" --grace-period=0 --force

EVENT_ID="chaos-mongo-${START_TS}"
log "Submitting async review during MongoDB failover (Idempotency-Key=${EVENT_ID})..."
HTTP_CODE="$(curl ${CURL_OPTS} -o /tmp/chaos-review-resp.json -w '%{http_code}' \
  -X POST "${STORE_URL}/api/products/ST-001/reviews" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ${EVENT_ID}" \
  -d '{"reviewer":"ChaosTest","rating":5,"comment":"Queued during MongoDB primary failover"}')"
log "POST /api/products/ST-001/reviews returned HTTP ${HTTP_CODE} (expected 202)"
[ "${HTTP_CODE}" = "202" ] || { echo "Expected HTTP 202, got ${HTTP_CODE}"; exit 1; }

kubectl -n "${NAMESPACE}" wait --for=condition=Ready "pod/${PRIMARY_POD}" --timeout=240s
NEW_PRIMARY="$(find_primary)"
END_TS="$(date +%s)"
RTO="$((END_TS - START_TS))"
log "New PRIMARY is ${NEW_PRIMARY}; full recovery in ${RTO}s"

FOUND=0
for _ in $(seq 1 20); do
  if curl ${CURL_OPTS} "${STORE_URL}/api/products/ST-001/reviews" | grep -q "${EVENT_ID}"; then
    FOUND=1
    break
  fi
  sleep 2
done
[ "${FOUND}" -eq 1 ] || { echo "Queued review ${EVENT_ID} was not found in MongoDB after failover"; exit 1; }

stop_http_probe
log "=== MongoDB Failover Test PASSED (RTO=${RTO}s, review persisted) ==="
