FROM node:24-bookworm-slim AS build

RUN npm install -g pnpm@11.28.5

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor/ vendor/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/attributes/package.json packages/attributes/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/llm/package.json packages/llm/
COPY packages/memory/package.json packages/memory/
COPY packages/telegram/package.json packages/telegram/

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm --filter @secho/web build

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV WEB_DIST_DIR=/app/apps/web/dist

WORKDIR /app

COPY --from=build --chown=node:node /app /app

USER node

EXPOSE 3000

CMD ["node", "apps/server/src/main.ts"]
