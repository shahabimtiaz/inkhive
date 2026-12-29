# Build context: the repository root
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @inkhive/server --no-audit --no-fund
COPY apps/server apps/server
RUN npm run build --workspace @inkhive/server \
 && npm prune --omit=dev --workspace @inkhive/server --no-audit --no-fund

FROM node:24-alpine
ENV NODE_ENV=production DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:8080/ready || exit 1
# The process saves all open documents on SIGTERM, which only reaches it without a shell or npm in between.
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/server/dist/main.js"]
