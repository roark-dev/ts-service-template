# Multi-stage build: compile with devDependencies, ship with --omit=dev.
# The phantom-dependency lint ban (eslint.config.mjs) exists precisely so this
# image cannot be missing a transitively-resolved package at runtime.

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Migrations ride along so `node dist/infra/db/migrate.js` works in-container.
COPY src/infra/db/migrations ./dist/infra/db/migrations
USER node
# Default to the API; override for the worker:
#   docker run <image> node dist/worker/index.js
CMD ["node", "dist/api/index.js"]
