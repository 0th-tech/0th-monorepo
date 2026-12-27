import { PROVIDERS } from "@0th/sdk";
import {
  deploymentFile,
  readDeployment,
  readSettings,
} from "@0th/starknet-tooling";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";
import type { DemoConfig } from "./src/config.ts";

const network = process.env.NETWORK ?? "devnet";

// The page reads the chain itself, so it uses a public node whose address holds no secret key
const PAGE_NODES: Record<
  string,
  Pick<DemoConfig, "rpcUrl" | "faucetUrl" | "explorerUrl">
> = {
  devnet: { rpcUrl: "http://127.0.0.1:5050/rpc" },
  sepolia: {
    rpcUrl: "https://sepolia.nodes.starknet.org/rpc/v0_10",
    faucetUrl: "https://faucet.starknet.io",
    explorerUrl: "https://sepolia.voyager.online/tx/",
  },
};

const SERVER = "http://127.0.0.1:3001";
const proxy = {
  "/api": {
    target: SERVER,
    rewrite: (path: string) => path.slice("/api".length),
  },
};

export default defineConfig(async () => {
  const env = await readSettings(network);
  const { account, loginChecker } = await readDeployment(
    deploymentFile(network),
  );
  const demo: DemoConfig = {
    network,
    issuer: PROVIDERS.google.issuer,
    authUrl: PROVIDERS.google.authUrl,
    clientId: env("PROVIDER_CLIENT_ID"),
    classHash: account.classHash,
    loginChecker: loginChecker.address,
    ...PAGE_NODES[network]!,
  };
  return {
    plugins: [solid()],
    define: { __DEMO__: JSON.stringify(demo) },
    preview: { port: 5173, strictPort: true, proxy },
  };
});
