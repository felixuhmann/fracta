# Production image. Behind a reverse proxy, set PUBLIC_ORIGIN (and usually CLIENT_IP_HEADER).
# Mount a volume at /home/node/.fracta to keep run state and the session signing key across deploys.
FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* && mkdir -p /app /home/node/.fracta && chown node:node /app /home/node/.fracta
WORKDIR /app
USER node
COPY --chown=node:node package.json package-lock.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma

FROM base AS build
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
RUN npm run build

FROM base
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node . .
COPY --from=build --chown=node:node /app/dist ./dist
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
EXPOSE 3000
CMD ["node_modules/.bin/tsx", "src/server.ts"]
