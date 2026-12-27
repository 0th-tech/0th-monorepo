import {
  Account,
  hash,
  type ProviderInterface,
  RpcError,
  type Signature,
  Signer,
  type SignerInterface,
} from "starknet";
import { waitForSuccess } from "./transaction.ts";

// The salt never changes, so the same provider user always gets the same address
const SALT = "0x0";

// What all accounts of a dapp share
export type AccountConfig = { classHash: string; loginChecker: string };

export function getAccount(
  provider: ProviderInterface,
  { classHash, loginChecker }: AccountConfig,
  identity: string,
  signer: SignerInterface,
): Account {
  const address = hash.calculateContractAddressFromHash(
    SALT,
    classHash,
    [identity, loginChecker],
    0,
  );
  // Otherwise starknet.js reads the class from a node that may not see a new account yet
  return new Account({ provider, address, signer, cairoVersion: "1" });
}

// Neither a new account nor the login checker has a key, so neither takes a signature
export class UnsignedSigner extends Signer {
  protected override async signRaw(): Promise<Signature> {
    return [];
  }
}

// The account pays for its own creation, so its address must hold funds first
export async function ensureAccountDeployed(
  provider: ProviderInterface,
  config: AccountConfig,
  identity: string,
) {
  const account = getAccount(provider, config, identity, new UnsignedSigner());
  if (await isDeployed(provider, account.address)) return;

  const { transaction_hash } = await account.deployAccount(
    {
      classHash: config.classHash,
      constructorCalldata: [identity, config.loginChecker],
      addressSalt: SALT,
    },
    // The account refuses a tip on its creation, and starknet.js adds one by default
    { tip: 0n },
  );
  await waitForSuccess(provider, transaction_hash);
}

export async function isDeployed(provider: ProviderInterface, address: string) {
  try {
    await provider.getClassHashAt(address);
    return true;
  } catch (e) {
    if (e instanceof RpcError && e.isType("CONTRACT_NOT_FOUND")) return false;
    throw e;
  }
}

// False too before the account exists, since it holds no key yet
export async function isKeyRegistered(
  provider: ProviderInterface,
  address: string,
  keyHash: string,
) {
  try {
    const [registered] = await provider.callContract({
      contractAddress: address,
      entrypoint: "is_key",
      calldata: [keyHash],
    });
    return BigInt(registered) === 1n;
  } catch (e) {
    if (e instanceof RpcError && e.isType("CONTRACT_NOT_FOUND")) return false;
    throw e;
  }
}
