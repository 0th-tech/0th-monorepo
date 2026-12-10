FROM node:26.10.0-slim

ARG PNPM_VERSION=12.16.1
RUN npm install -g pnpm@${PNPM_VERSION}

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY services/server/package.json services/server/
COPY packages/protocol/package.json packages/protocol/
RUN pnpm install --frozen-lockfile --prod --filter @0th/server...
COPY packages/protocol/src packages/protocol/src
COPY services/server/src services/server/src

WORKDIR /app/services/server
USER node

CMD ["node", "src/main.ts"]
