FROM node:26.13.1-slim

ARG PNPM_VERSION=12.21.0
RUN npm install -g pnpm@${PNPM_VERSION}

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY services/key-sync/package.json services/key-sync/
COPY packages/protocol/package.json packages/protocol/
RUN pnpm install --frozen-lockfile --prod --filter key-sync...
COPY packages/protocol/src packages/protocol/src

COPY services/key-sync/src services/key-sync/src

WORKDIR /app/services/key-sync
USER node

CMD ["node", "src/main.ts"]
