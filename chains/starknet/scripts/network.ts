import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { Account } from "starknet";

const NETWORKS = ["devnet", "sepolia"];
const network = process.env.NETWORK ?? "devnet";
if (!NETWORKS.includes(network)) {
  throw new Error(
    `unknown NETWORK ${network}, expected one of: ${NETWORKS.join(", ")}`,
  );
}
const settings = parseEnv(
  await readFile(new URL(`../../../.env.${network}`, import.meta.url), "utf8"),
);

function env(name: string) {
  const value = settings[name];
  if (!value) throw new Error(`${name} is missing from .env.${network}`);
  return value;
}

export const deployer = new Account({
  provider: {
    nodeUrl: env("STARKNET_RPC_URL"),
    transactionRetryIntervalFallback: 1000,
  },
  address: env("DEPLOYER_ADDRESS"),
  signer: env("DEPLOYER_PRIVATE_KEY"),
});

export const deploymentFile = new URL(
  `../deployments/${network}.json`,
  import.meta.url,
);
