FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/agent/package.json apps/agent/
COPY apps/web/package.json apps/web/
COPY packages/database/package.json packages/database/
COPY packages/types/package.json packages/types/
COPY packages/eslint-config/package.json packages/eslint-config/
COPY packages/typescript-config/package.json packages/typescript-config/
COPY .npmrc ./

RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci --no-audit --no-fund

COPY . .

RUN npm run build -- --filter=@cafe-project/api

FROM node:24-alpine AS production-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/agent/package.json apps/agent/
COPY apps/web/package.json apps/web/
COPY packages/database/package.json packages/database/
COPY packages/types/package.json packages/types/
COPY packages/eslint-config/package.json packages/eslint-config/
COPY packages/typescript-config/package.json packages/typescript-config/
COPY .npmrc ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci --omit=dev --prefer-offline --ignore-scripts --no-audit --no-fund
COPY packages/database/prisma/schema packages/database/prisma/schema
RUN npm run generate -w @cafe-project/database

FROM node:24-alpine AS runner
WORKDIR /app
COPY --from=production-deps --chown=node:node /app/node_modules /app/node_modules
COPY --from=builder --chown=node:node /app/package.json /app/package.json
COPY --from=builder --chown=node:node /app/apps/api/package.json /app/apps/api/package.json
COPY --from=builder --chown=node:node /app/apps/agent/package.json /app/apps/agent/package.json
COPY --from=builder --chown=node:node /app/packages/database/package.json /app/packages/database/package.json
COPY --from=builder --chown=node:node /app/packages/types/package.json /app/packages/types/package.json
COPY --from=builder --chown=node:node /app/apps/api/dist /app/apps/api/dist
COPY --from=builder --chown=node:node /app/apps/agent/dist /app/apps/agent/dist
COPY --from=builder --chown=node:node /app/packages/database/dist /app/packages/database/dist
COPY --from=builder --chown=node:node /app/packages/database/prisma/deploy.mjs /app/packages/database/prisma/deploy.mjs
COPY --from=builder --chown=node:node /app/packages/database/prisma/schema /app/packages/database/prisma/schema
USER node

EXPOSE 5000

CMD ["sh", "-c", "node packages/database/prisma/deploy.mjs && exec npm run start -w @cafe-project/api"]
