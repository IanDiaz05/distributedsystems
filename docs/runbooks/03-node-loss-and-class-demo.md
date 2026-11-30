# Runbook 03 — Pérdida de Nodo y Demo en Clase (`debian`)

## Topología física y quórum

| Nodo | Zona | Hardware | Taint / Longhorn | Rol de quórum |
|---|---|---|---|---|
| `desktop` | `zone-a` | 24 GiB RAM | Sin taint / Longhorn activo | Control-plane K3s, Traefik `100.123.61.16`, mayoría 2/3 en Galera, MongoDB, Redis y `store-rabbitmq`, LGTM y Wazuh |
| `debian` | `zone-b` | 16 GiB RAM | Sin taint / Longhorn activo | 1/3 réplica de datos y `store-rabbitmq`, workloads `store-apps`, controladores FluxCD |
| `workstation-8gb` | `zone-c` | 8 GiB RAM | `role=transient-worker:NoSchedule`, **sin Longhorn** | Solo workloads stateless (`web`, `api`, `worker`) + DaemonSets de observabilidad/seguridad |

Gracias a la afinidad suave 2+1 hacia `zone-a` (`desktop`), si `debian` o `workstation-8gb` se suspenden o pierden conectividad, `desktop` conserva quórum estricto (2/3) en todas las bases de datos y en `store-rabbitmq`, manteniendo disponibilidad continua.

## Procedimiento de demostración en clase (desconexión simulada de `debian`)

### Opción A — Script automatizado seguro (recomendado en aula)

```bash
STORE_URL=https://100.123.61.16 HOLD_SECONDS=45 ./scripts/chaos/05-simulate-debian-disconnect.sh debian
```

1. Inicia sonda HTTP continua sobre `/api/products/cheapest`.
2. Ejecuta `kubectl cordon debian` y `kubectl drain debian --ignore-daemonsets --delete-emptydir-data --force`.
3. Envía una reseña asíncrona (`POST /api/products/ST-001/reviews`) verificando `202 Accepted` y posterior persistencia idempotente por `store-worker`.
4. Restaura automáticamente `kubectl uncordon debian` al finalizar (o con `Ctrl+C`) y verifica que todos los deployments vuelven a `Ready`.

### Opción B — Detención real del agente en `debian`

1. En `debian`: `sudo systemctl stop k3s-agent`.
2. Verificar continuidad desde `desktop`: `curl -sk https://100.123.61.16/api/products/cheapest`.
3. Reconectar `debian`: `sudo systemctl start k3s-agent` y verificar volúmenes Longhorn (`kubectl -n longhorn-system get volumes.longhorn.io`).
