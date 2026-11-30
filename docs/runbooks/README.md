# Runbooks Operativos — Distributed Store (K3s + FluxCD)

Procedimientos operativos estándar para el clúster K3s (`v1.37.2+k3s1`, contexto `store-k3s`) de **3 nodos físicos** sobre Tailscale:
- **`desktop`** (PC Escritorio, 24 GiB RAM, `control-plane`, `zone-a`, Longhorn activo, Traefik `100.123.61.16`)
- **`debian`** (Laptop Principal, 16 GiB RAM, `worker`, `zone-b`, Longhorn activo)
- **`workstation-8gb`** (Laptop Workstation, 8 GiB RAM, `worker`, `zone-c`, taint `role=transient-worker:NoSchedule`, **sin discos Longhorn** — solo pods stateless `web`/`api`/`worker`)

## Índice

| # | Runbook | Cuándo usarlo |
|---|---|---|
| 01 | [Despliegue y GitOps (FluxCD)](./01-deploy-and-gitops.md) | Reconciliar Flux, imágenes GHCR, secretos SOPS y flujo `git pull --rebase` |
| 02 | [Rollback de Aplicaciones e Infraestructura](./02-rollback.md) | Revertir versiones defectuosas o pausar `ImageUpdateAutomation` |
| 03 | [Pérdida de Nodo y Demo en Clase (`debian`)](./03-node-loss-and-class-demo.md) | Contingencia ante caída de `debian`/`workstation-8gb`/`desktop` y demo en clase |
| 04 | [Failover, Respaldo y Restauración de Datos](./04-data-tier-failover-and-backup.md) | MariaDB Galera, MongoDB ReplicaSet, Redis Sentinel y definiciones RabbitMQ |
| 05 | [Backlog de Colas y Dead-Letter Queues (RabbitMQ)](./05-queue-backlog-and-dlq.md) | Operar `store-rabbitmq`, escalar `worker` y reinyectar `reviews.dlq` / `catalog.dlq` |
| 06 | [Incidentes de Seguridad, Wazuh, TLS y Rate Limiting](./06-security-incident-wazuh.md) | Triage Wazuh, credenciales sin texto plano, certificados TLS y rate limiting Traefik |

## Accesos de referencia

- **Tienda (Traefik HTTPS/HTTP):** `https://100.123.61.16/` (`Host: store.local`)
- **Grafana LGTM:** `https://grafana.store.local` (o `kubectl -n observability port-forward svc/grafana 3000:80`)
- **Wazuh Dashboard:** `https://wazuh.store.local` (o `kubectl -n security port-forward svc/wazuh-dashboard 5601:5601`)
- **RabbitMQ Management:** `kubectl -n messaging port-forward svc/store-rabbitmq 15672:15672`
