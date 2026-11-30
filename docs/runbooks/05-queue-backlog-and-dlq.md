# Runbook 05 — Backlog de Colas y Dead-Letter Queues (RabbitMQ)

## Topología declarativa (`store-rabbitmq`)

- **Exchange principal:** `store.events` (`topic`, durable)
- **Dead-Letter Exchange:** `store.dlx` (`direct`, durable)
- **Quorum Queues:**
  - `reviews.created` -> DLQ `reviews.dlq` (`x-delivery-limit: 5`, idempotencia por `eventId`)
  - `catalog.changed` -> DLQ `catalog.dlq` (`x-delivery-limit: 5`)
  - `catalog.refresh` -> DLQ `catalog.dlq` (`x-delivery-limit: 5`)

## 1. Inspeccionar colas y consumidores

```bash
kubectl -n messaging exec store-rabbitmq-server-0 -- \
  rabbitmqctl list_queues name type messages_ready messages_unacknowledged consumers
```

## 2. Mitigar acumulación (Backlog)

```bash
kubectl -n store-apps get pods -l app=worker -o wide
kubectl -n store-apps logs -l app=worker --tail=100
kubectl -n store-apps exec deploy/worker -- wget -qO- http://localhost:8081/readyz
kubectl -n store-apps scale deployment/worker --replicas=4
```

## 3. Inspeccionar y reinyectar `reviews.dlq` / `catalog.dlq`

```bash
kubectl -n messaging port-forward svc/store-rabbitmq 15672:15672
kubectl -n messaging get secret store-rabbitmq-default-user -o jsonpath='{.data.username}' | base64 -d; echo
kubectl -n messaging get secret store-rabbitmq-default-user -o jsonpath='{.data.password}' | base64 -d; echo
```

Gracias al índice único sobre `eventId` en MongoDB (`store_reviews.product_reviews`), reinyectar eventos fallidos por caída transitoria es 100% idempotente. Los payloads inválidos (`PermanentMessageError`) deben archivarse y descartarse.

## 4. Forzar precarga de caché anti-stampede

```bash
curl -sk -X POST https://100.123.61.16/api/catalog/refresh
```
