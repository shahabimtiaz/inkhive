# Build context: the repository root
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @inkhive/web --no-audit --no-fund
COPY apps/web apps/web
RUN npm run build --workspace @inkhive/web

FROM nginxinc/nginx-unprivileged:alpine
ENV INKHIVE_SERVER_URL=http://server:8080 \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
    NGINX_ENVSUBST_FILTER="^(INKHIVE_SERVER_URL|NGINX_LOCAL_RESOLVERS)$"
COPY apps/web/nginx/proxy-headers.conf apps/web/nginx/security-headers.conf /etc/nginx/snippets/
COPY apps/web/nginx/default.conf.template /etc/nginx/templates/
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s \
  CMD wget -qO /dev/null http://127.0.0.1:8080/ || exit 1
