# Multi-stage build: compile with devDependencies, ship with --omit=dev.
# The phantom-dependency lint ban (eslint.config.mjs) exists precisely so this
# image cannot be missing a transitively-resolved package at runtime.

FROM public.ecr.aws/docker/library/node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.refs.json tsconfig.build.json ./
COPY src ./src
COPY web ./web
ENV API_ORIGIN=http://api:3000
RUN npm run build:web
RUN npm run build:api

FROM public.ecr.aws/docker/library/node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
# Better Auth has optional peers for other frameworks and the Drizzle CLI.
# The API only needs the runtime adapter and the PostgreSQL driver.
RUN npm ci --omit=dev --omit=optional && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
COPY infra/web.mjs ./web/server.mjs
# Migrations ride along so `node dist/infra/db/migrate.js` works in-container.
COPY src/infra/db/migrations ./dist/infra/db/migrations
USER node
# Default to the API; override for the worker:
#   docker run <image> node dist/worker/index.js
CMD ["node", "dist/api/index.js"]
