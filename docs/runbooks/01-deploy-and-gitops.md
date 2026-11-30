# Runbook 01 — Despliegue y Operación GitOps (FluxCD)

## Cadena de reconciliación

```text
platform-operators -> platform-cert-manager -> platform-pki
                   -> platform-longhorn
                   -> platform-data-tier
                   -> platform-rabbitmq (store-rabbitmq + topology + rabbitmq-credentials)
                   -> store-apps (web, api, worker)
                   -> platform-observability (Loki, Tempo, Mimir, Grafana, OTel)
                   -> platform-security (Wazuh Indexer/Manager/Dashboard/Agents)
```

## Flujo seguro de `git push` (evitar conflictos con `fluxcdbot`)

`fluxcdbot` realiza commits automáticos en `main` al actualizar tags en `deploy/overlays/prod/kustomization.yaml`. Antes de publicar cambios:

```bash
git pull --rebase origin main
git push origin main
```

> **Nota tras el primer push de `store-worker`:** marcar el paquete `ghcr.io/iandiaz05/store-worker` como **Public** en GitHub Packages para que los 3 nodos puedan descargarlo sin `imagePullSecrets`.

## Verificar estado del clúster

```bash
kubectl --context store-k3s get nodes -o wide
flux get kustomizations -A
flux get helmreleases -A
flux get images all -n flux-system
```

## Forzar reconciliación inmediata

```bash
flux reconcile source git flux-system
flux reconcile kustomization platform-pki --with-source
flux reconcile kustomization platform-rabbitmq --with-source
flux reconcile kustomization store-apps --with-source
flux reconcile kustomization platform-observability --with-source
flux reconcile kustomization platform-security --with-source
```

## Verificación post-despliegue (smoke checks)

```bash
kubectl -n store-apps rollout status deployment/web deployment/api deployment/worker
curl -sk https://100.123.61.16/api/readyz
```

## Cutover de Docker Compose

`docker-compose.yml`, `haproxy/` y `keepalived/` se conservan intactos únicamente para compatibilidad del entorno local de desarrollo. El tráfico del clúster K3s entra exclusivamente por Traefik (`100.123.61.16`) con TLS y rate limiting.
