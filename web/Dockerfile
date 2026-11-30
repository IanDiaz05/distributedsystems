# Stage 1: extract prebuilt ngx_otel_module.so + its shared-library deps
FROM nginx:1.27-alpine-otel AS otel

# Inspect ldd output and export the module plus /usr/lib deps that the
# unprivileged runtime image does not already ship (skip musl and common
# Alpine libs: zlib, OpenSSL, c-ares).
RUN set -eux; \
    mkdir -p /export/usr/lib/nginx/modules /export/usr/lib; \
    cp -a /usr/lib/nginx/modules/ngx_otel_module.so /export/usr/lib/nginx/modules/; \
    ldd /usr/lib/nginx/modules/ngx_otel_module.so \
      | awk '/=> \// { print $3 }' \
      | sort -u \
      | while read -r dep; do \
          case "$dep" in \
            /lib/*) continue ;; \
            /usr/lib/libz.so*|/usr/lib/libssl.so*|/usr/lib/libcrypto.so*|/usr/lib/libcares.so*) continue ;; \
          esac; \
          cp -a "$dep" /export/usr/lib/; \
          if [ -L "$dep" ]; then \
            cp -a "$(readlink -f "$dep")" /export/usr/lib/; \
          fi; \
        done

# Stage 2: unprivileged nginx runtime with OTel module layered in
FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY --from=otel /export/usr/lib/ /usr/lib/

ENV API_UPSTREAM=http://api:8080/
ENV OTEL_COLLECTOR_GRPC=otel-collector-gateway.observability.svc.cluster.local:4317
ENV OTEL_COLLECTOR_HTTP=http://otel-collector-gateway.observability.svc.cluster.local:4318/
ENV NGINX_ENVSUBST_FILTER=API_UPSTREAM|OTEL_COLLECTOR_GRPC|OTEL_COLLECTOR_HTTP

COPY --chown=nginx:nginx nginx-main.conf /etc/nginx/nginx.conf
COPY --chown=nginx:nginx site1/ /usr/share/nginx/html/
COPY --chown=nginx:nginx catalog.js catalog.css /usr/share/nginx/
COPY --chown=nginx:nginx nginx.conf.template /etc/nginx/templates/default.conf.template

USER nginx
EXPOSE 8080
