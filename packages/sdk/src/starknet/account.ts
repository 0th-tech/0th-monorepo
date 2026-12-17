import {
  Account,
  hash,
  type ProviderInterface,
  type SignerInterface,
} from "starknet";
import { waitForSuccess } from "./transaction.ts";

// The salt never changes, so the same owner key always gives the same address
const SALT = "0x0";

// For now the owner key never expires, until login proofs can add keys
export async function getAccount(
  provider: ProviderInterface,
  classHash: string,
  owner: SignerInterface,
): Promise<Account> {
  const address = hash.calculateContractAddressFromHash(
    SALT,
    classHash,
    [await owner.getPubKey()],
    0,
  );
  return new Account({ provider, address, signer: owner });
}

// The account pays for its own deployment, so its address must hold funds first
export async function deployAccount(account: Account, classHash: string) {
  const { transaction_hash } = await account.deployAccount({
    classHash,
    constructorCalldata: [await account.signer.getPubKey()],
    addressSalt: SALT,
  });
  await waitForSuccess(account.provider, transaction_hash);
}
