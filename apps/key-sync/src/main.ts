import {
  fetchProviderKeys,
  providerKeyHash,
  PROVIDERS,
  waitForSuccess,
} from "@0th/sdk";
import { loadNetwork, readDeployment } from "@0th/starknet-tooling";
import { writeFile } from "node:fs/promises";
import { type Key, keySync, repeat } from "./sync.ts";

const { deployer, deploymentFile } = await loadNetwork();
const { registry } = await readDeployment(deploymentFile);

async function readKeys(): Promise<Key[]> {
  const keys: Key[] = [];
  for (const { issuer, keysUrl } of Object.values(PROVIDERS)) {
    for (const { id, modulus } of await fetchProviderKeys(keysUrl)) {
      keys.push({ issuer, id, hash: providerKeyHash(issuer, modulus) });
    }
  }
  return keys;
}

async function renew(keys: Key[]) {
  const { transaction_hash } = await deployer.execute(
    keys.map(({ hash }) => ({
      contractAddress: registry.address,
      entrypoint: "renew_key",
      calldata: [hash],
    })),
  );
  await waitForSuccess(deployer.provider, transaction_hash);
  for (const { issuer, id, hash } of keys) {
    console.log(`renewed ${issuer} key ${id}, hash ${hash}`);
  }
}

const sync = keySync(readKeys, renew);
await repeat(async () => {
  await sync();
  // The healthcheck in the Dockerfile reads the age of this file
  await writeFile("/tmp/synced", "");
});
