# Runbook 02 — Rollback

> **Principio GitOps:** no dejes cambios manuales con `kubectl edit`/`kubectl set image` sin reflejarlos en Git; FluxCD revertirá el drift automáticamente.

## 1. Rollback estándar (Git Revert)

```bash
git pull --rebase origin main
git log --oneline -n 10
git revert <commit-sha>
git push origin main
flux reconcile kustomization store-apps --with-source
```

## 2. Rollback de emergencia de una imagen

```bash
# 1. Pausar la automatización de imágenes
flux suspend image update store-apps

# 2. Mitigación inmediata en caliente
kubectl -n store-apps rollout undo deployment/api
kubectl -n store-apps rollout undo deployment/worker
kubectl -n store-apps rollout undo deployment/web

# 3. Fijar el tag bueno en deploy/overlays/prod/kustomization.yaml, commit + push y reactivar
flux resume image update store-apps
```

## 3. Rollback de un HelmRelease

```bash
flux get helmreleases -A
# Revertir valores en deploy/platform/<componente>/ en Git y reconciliar:
flux reconcile helmrelease grafana -n observability --force
```
