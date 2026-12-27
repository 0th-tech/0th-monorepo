FROM node:26.10.0-slim
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"

COPY packages/sdk/package.json packages/sdk/
COPY chains/starknet/tooling/package.json chains/starknet/tooling/
COPY apps/key-sync/package.json apps/key-sync/
RUN pnpm install --frozen-lockfile --prod --filter @0th/key-sync...

COPY packages/sdk/src packages/sdk/src
COPY chains/starknet/tooling/src chains/starknet/tooling/src
COPY apps/key-sync/src apps/key-sync/src

USER node
# A sync runs every 10 minutes
HEALTHCHECK --start-period=1m --start-interval=1s CMD find /tmp/synced -mmin -30 | grep -q .
CMD ["node", "apps/key-sync/src/main.ts"]
