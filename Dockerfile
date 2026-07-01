# syntax=docker/dockerfile:1

# --- deps: production node_modules only -------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
# --ignore-scripts: don't run arbitrary package postinstall hooks in the image.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts

# --- build: full deps + compile TypeScript ----------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npm run build

# --- runtime: minimal, non-root ---------------------------------------------
FROM node:22-alpine AS runtime

LABEL org.opencontainers.image.title="approval-service" \
      org.opencontainers.image.description="Content approval service (NestJS + PostgreSQL)" \
      org.opencontainers.image.source="https://example.com/approval-service" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false
WORKDIR /app

# Non-root user; tini for correct signal handling / zombie reaping.
RUN apk add --no-cache tini && \
    addgroup -g 1001 -S nodejs && \
    adduser -S appuser -u 1001 -G nodejs

# Copy only what runtime needs, owned by the non-root user.
COPY --from=deps  --chown=appuser:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=appuser:nodejs /app/dist ./dist
COPY --chown=appuser:nodejs package*.json ./
COPY --chown=appuser:nodejs docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

USER 1001
EXPOSE 3000

# Liveness probe hits /health with no extra tooling (uses built-in node http).
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--", "./docker-entrypoint.sh"]
CMD ["node", "dist/main.js"]
