FROM nginx/nginx-unprivileged:1.27-alpine-otel

ENV API_UPSTREAM=http://api:8080/
ENV OTEL_COLLECTOR_GRPC=otel-collector-gateway.observability.svc.cluster.local:4317
ENV OTEL_COLLECTOR_HTTP=http://otel-collector-gateway.observability.svc.cluster.local:4318/
ENV NGINX_ENVSUBST_FILTER=API_UPSTREAM|OTEL_COLLECTOR_GRPC|OTEL_COLLECTOR_HTTP

COPY --chown=nginx:nginx nginx-main.conf /etc/nginx/nginx.conf
COPY --chown=nginx:nginx site1/ /usr/share/nginx/html/
COPY --chown=nginx:nginx catalog.js catalog.css /usr/share/nginx/
COPY --chown=nginx:nginx nginx.conf.template /etc/nginx/templates/default.conf.template

EXPOSE 8080
