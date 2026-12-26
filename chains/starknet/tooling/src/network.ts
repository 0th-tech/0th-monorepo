import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { Account } from "starknet";

const NETWORKS = ["devnet", "sepolia"];

export type Deployment = {
  account: { classHash: string };
  loginChecker: { classHash: string; address: string };
  registry: { classHash: string; address: string };
};

export function deploymentFile(network: string): URL {
  return new URL(`../../deployments/${network}.json`, import.meta.url);
}

export async function readDeployment(file: URL): Promise<Deployment> {
  return JSON.parse(await readFile(file, "utf8"));
}

export async function loadNetwork(name = process.env.NETWORK ?? "devnet") {
  if (!NETWORKS.includes(name)) {
    throw new Error(
      `unknown NETWORK ${name}, expected one of: ${NETWORKS.join(", ")}`,
    );
  }
  const settings = parseEnv(
    await readFile(new URL(`../../.env.${name}`, import.meta.url), "utf8"),
  );
  const env = (key: string) => {
    const value = settings[key];
    if (!value) throw new Error(`${key} is missing from .env.${name}`);
    return value;
  };

  return {
    name,
    proverUrl: () => env("PROVER_URL"),
    deployer: new Account({
      provider: {
        nodeUrl: env("STARKNET_RPC_URL"),
        transactionRetryIntervalFallback: 1000,
      },
      address: env("DEPLOYER_ADDRESS"),
      signer: env("DEPLOYER_PRIVATE_KEY"),
    }),
    deploymentFile: deploymentFile(name),
  };
}
