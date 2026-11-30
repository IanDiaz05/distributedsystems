# Kubernetes Failover & Chaos Validation Report

- Executed at: 2026-11-30T06:47:41Z
- Target URL: https://100.123.61.16

| Scenario | Status | Duration (s) |
|---|---|---|
| `01-failover-galera.sh` | **FAIL** | 0 |
| `02-failover-mongodb.sh` | **FAIL** | 0 |
| `03-failover-redis.sh` | **FAIL** | 0 |
| `04-failover-rabbitmq.sh` | **FAIL** | 1 |
| `05-simulate-debian-disconnect.sh` | **FAIL** | 0 |
