import { isDeployed, waitForSuccess } from "@0th/sdk";
import { readFile } from "node:fs/promises";
import type { Account } from "starknet";

export const buildDir = new URL("../../contracts/target/dev/", import.meta.url);

export async function readBuild(file: string) {
  return JSON.parse(await readFile(new URL(file, buildDir), "utf8"));
}

export async function ensureDeclared(
  account: Account,
  name: string,
): Promise<string> {
  const { transaction_hash, class_hash } = await account.declareIfNot({
    contract: await readBuild(`${name}.contract_class.json`),
    casm: await readBuild(`${name}.compiled_contract_class.json`),
  });
  if (transaction_hash) {
    await waitForSuccess(account.provider, transaction_hash);
    console.log(`declared ${name} ${class_hash}`);
  } else {
    console.log(`${name} ${class_hash} is already declared`);
  }
  return class_hash;
}

export async function ensureDeployed(
  account: Account,
  name: string,
  constructorCalldata: string[],
): Promise<{ classHash: string; address: string }> {
  const classHash = await ensureDeclared(account, name);
  const {
    calls,
    addresses: [address],
  } = account.deployer.buildDeployerCall(
    // With a fixed salt and unique off, the address depends only on the class and calldata
    { classHash, salt: "0x0", unique: false, constructorCalldata },
    account.address,
  );
  if (await isDeployed(account.provider, address)) {
    console.log(`${name} ${address} is already deployed`);
  } else {
    const { transaction_hash } = await account.execute(calls);
    await waitForSuccess(account.provider, transaction_hash);
    console.log(`deployed ${name} ${address}`);
  }
  return { classHash, address };
}
