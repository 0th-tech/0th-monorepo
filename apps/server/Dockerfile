FROM node:26.10.0-slim
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"

COPY packages/sdk/package.json packages/sdk/
COPY chains/starknet/tooling/package.json chains/starknet/tooling/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --prod --filter @0th/server...

COPY packages/sdk/src packages/sdk/src
COPY chains/starknet/tooling/src chains/starknet/tooling/src
COPY apps/server/src apps/server/src

USER node
# Any answer will do, even an unknown route
HEALTHCHECK --start-period=1m --start-interval=1s CMD node -e "fetch('http://127.0.0.1:3001')"
CMD ["node", "apps/server/src/main.ts"]
