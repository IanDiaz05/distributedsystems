#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
REPORT_PATH="${REPORT_PATH:-${DIR}/../../docs/tests/k8s-failover-report.md}"
mkdir -p "$(dirname "${REPORT_PATH}")"

TESTS=(
  "01-failover-galera.sh"
  "02-failover-mongodb.sh"
  "03-failover-redis.sh"
  "04-failover-rabbitmq.sh"
  "05-simulate-debian-disconnect.sh"
)

{
  echo "# Kubernetes Failover & Chaos Validation Report"
  echo ""
  echo "- Executed at: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "- Target URL: ${STORE_URL:-https://100.123.61.16}"
  echo ""
  echo "| Scenario | Status | Duration (s) |"
  echo "|---|---|---|"
} > "${REPORT_PATH}"

OVERALL=0
for script in "${TESTS[@]}"; do
  start="$(date +%s)"
  echo ">>> Running ${script} ..."
  if bash "${DIR}/${script}"; then
    status="PASS"
  else
    status="FAIL"
    OVERALL=1
  fi
  end="$(date +%s)"
  echo "| \`${script}\` | **${status}** | $((end - start)) |" >> "${REPORT_PATH}"
done

echo ""
echo "Report saved to ${REPORT_PATH}"
exit "${OVERALL}"
