# Runbook 06 — Incidentes de Seguridad, Wazuh, TLS y Rate Limiting

## 1. Verificar Wazuh y agentes en los 3 nodos

```bash
kubectl -n security get pods -o wide
# Deben verse wazuh-indexer-0, wazuh-manager-0, wazuh-dashboard-*, y pods wazuh-agent en desktop, debian y workstation-8gb
kubectl -n security exec wazuh-manager-0 -- /var/ossec/bin/agent_control -l
```

## 2. Credenciales de Wazuh (cero secretos en claro en Git)

`Job/wazuh-credentials-init` genera automáticamente `Secret/wazuh-credentials` en el namespace `security` si no existe. Para leer la contraseña generada o sustituirla por un secreto SOPS (`wazuh-credentials.enc.yaml` cifrado con `sops -e -i`):

```bash
kubectl -n security get secret wazuh-credentials -o jsonpath='{.data.INDEXER_PASSWORD}' | base64 -d; echo
```

## 3. Triage de alertas críticas

- **Regla 100100 (nivel 7):** `kubectl exec` o acceso sensible a Secrets.
- **Regla 100101 (nivel 8):** Ráfaga de `429 Too Many Requests` en Traefik.
- **Regla 100102 (nivel 10):** Payloads malformados derivados a `reviews.dlq`.
- **FIM / Vulnerability Detection:** cambios inesperados en `/host/etc` o CVEs en los 3 nodos.

## 4. Certificados TLS (`cert-manager`) y Rate Limiting Traefik

```bash
kubectl get clusterissuers
kubectl get certificates -A

# Validar rate limiting en Traefik
for i in $(seq 1 150); do
  curl -sk -o /dev/null -w '%{http_code}\n' https://100.123.61.16/api/health
done | sort | uniq -c
```
