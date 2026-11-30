# Runbook 04 — Failover, Respaldo y Restauración de la Capa de Datos

## 1. Pruebas de failover automatizadas en vivo

```bash
STORE_URL=https://100.123.61.16 ./scripts/chaos/run-all-failover-tests.sh
```

Individualmente:
- `./scripts/chaos/01-failover-galera.sh`
- `./scripts/chaos/02-failover-mongodb.sh`
- `./scripts/chaos/03-failover-redis.sh`
- `./scripts/chaos/04-failover-rabbitmq.sh`

## 2. MariaDB Galera + MaxScale

```bash
ROOT_PW=$(kubectl -n data-tier get secret mariadb-secret -o jsonpath='{.data.root-password}' | base64 -d)
kubectl -n data-tier exec mariadb-galera-0 -c mariadb -- \
  mariadb -uroot -p"${ROOT_PW}" -e "SHOW STATUS LIKE 'wsrep_%';"

# Backup / Restore
kubectl -n data-tier exec mariadb-galera-0 -c mariadb -- \
  mariadb-dump -uroot -p"${ROOT_PW}" --single-transaction --databases store > backup-store-$(date +%F).sql
kubectl -n data-tier exec -i mariadb-galera-0 -c mariadb -- \
  mariadb -uroot -p"${ROOT_PW}" < backup-store-YYYY-MM-DD.sql
```

## 3. MongoDB ReplicaSet (`store-rs`)

```bash
MONGO_PW=$(kubectl -n data-tier get secret mongodb-secret -o jsonpath='{.data.root-password}' | base64 -d)
kubectl -n data-tier exec store-rs-0 -c mongod -- \
  mongosh --quiet -u store_admin -p "${MONGO_PW}" --authenticationDatabase admin --eval "rs.status().members.map(m => ({name:m.name, state:m.stateStr}))"

# Backup / Restore
kubectl -n data-tier exec store-rs-0 -c mongod -- \
  mongodump --uri="mongodb://store_admin:${MONGO_PW}@localhost:27017/store_reviews?authSource=admin" --archive > backup-reviews-$(date +%F).archive
kubectl -n data-tier exec -i store-rs-0 -c mongod -- \
  mongorestore --uri="mongodb://store_admin:${MONGO_PW}@localhost:27017/store_reviews?authSource=admin" --archive --drop < backup-reviews-YYYY-MM-DD.archive
```

## 4. Redis Sentinel (`catalog-cache`)

Caché descartable en modo master-only (`masterPoolSize: 1`, `replicaPoolSize: 0`):
```bash
kubectl -n data-tier exec rfs-catalog-cache-0 -- redis-cli -p 26379 SENTINEL master catalog-cache
```

## 5. Exportar definiciones de RabbitMQ (`store-rabbitmq`)

```bash
kubectl -n messaging exec store-rabbitmq-server-0 -- \
  rabbitmqctl export_definitions - > backup-rabbitmq-definitions-$(date +%F).json
```
