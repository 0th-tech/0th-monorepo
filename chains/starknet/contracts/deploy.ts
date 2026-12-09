import { readFileSync, writeFileSync } from "node:fs";
import { Account, RpcError, RpcProvider, hash, logger } from "starknet";
import { googleKeys, keyHash } from "@0th/protocol";

logger.setLogLevel("ERROR");

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run make deploy`);
  return value;
}

const deployment = process.argv[2];
if (!deployment) throw new Error("usage: node deploy.ts <deployment file>");
const provider = new RpcProvider({ nodeUrl: need("RPC_URL") });
const admin = new Account({
  provider,
  address: need("ADMIN_ADDRESS"),
  signer: need("ADMIN_PRIVATE_KEY"),
});

async function declare(name: string): Promise<string> {
  const read = (kind: string) =>
    JSON.parse(
      readFileSync(
        new URL(`target/release/${name}.${kind}.json`, import.meta.url),
        "utf8",
      ),
    );
  const { class_hash, transaction_hash } = await admin.declareIfNot({
    contract: read("contract_class"),
    casm: read("compiled_contract_class"),
  });
  if (transaction_hash) await provider.waitForTransaction(transaction_hash);
  return class_hash;
}

/** Deploys at an address set by the class and calldata alone, unless a contract is already there */
async function deployOnce(
  classHash: string,
  constructorCalldata: string[],
): Promise<string> {
  const address = hash.calculateContractAddressFromHash(
    0,
    classHash,
    constructorCalldata,
    0,
  );
  const deployed = await provider.getClassHashAt(address).catch((e) => {
    if (e instanceof RpcError && e.isType("CONTRACT_NOT_FOUND"))
      return undefined;
    throw e;
  });
  if (deployed) return address;
  const { contract_address, transaction_hash } = await admin.deployContract({
    classHash,
    constructorCalldata,
    salt: "0x0",
    unique: false,
  });
  await provider.waitForTransaction(transaction_hash);
  return contract_address;
}

const registry = await deployOnce(await declare("registry_Registry"), [
  admin.address,
]);
// A key stays valid for 30 days after its last renewal
const keys = await googleKeys();
await provider.waitForTransaction(
  (
    await admin.execute(
      [...keys.values()].map((modulus) => ({
        contractAddress: registry,
        entrypoint: "renew_key",
        calldata: [keyHash(modulus)],
      })),
    )
  ).transaction_hash,
);
const loginChecker = await deployOnce(
  await declare("login_checker_LoginChecker"),
  [registry],
);
// Each account is deployed at its user's identity, so only its class is declared here
const accountClass = await declare("account_Account");

const lines = `REGISTRY_ADDRESS=${registry}\nLOGIN_CHECKER_ADDRESS=${loginChecker}\nACCOUNT_CLASS_HASH=${accountClass}\n`;
writeFileSync(deployment, lines);
console.log(lines.trim());
