import { googleKeys, keyHash } from "@0th/protocol";
import { Account, RpcProvider } from "starknet";

// A renewal keeps a key valid for 30 days, so renewing once a day leaves a wide margin
const RENEW_ALL_EVERY_MS = 24 * 60 * 60 * 1000;
const EVERY_MS = 60 * 60 * 1000;
// A failed pass may leave a new Google key refused, so it cannot wait an hour
const RETRY_MS = 5 * 60 * 1000;

export type Registry = {
  isKey(hash: string): Promise<boolean>;
  /** Returns once the transaction has landed */
  renew(hashes: string[]): Promise<void>;
};

export function keySync(registry: Registry, keysUrl: string) {
  let renewedAllAt = -Infinity;
  return async () => {
    const served = [...(await googleKeys(keysUrl))].map(([kid, modulus]) => ({
      kid,
      hash: keyHash(modulus),
    }));
    const now = Date.now();
    const all = now - renewedAllAt >= RENEW_ALL_EVERY_MS;
    const known = all
      ? []
      : await Promise.all(served.map((key) => registry.isKey(key.hash)));
    const renewed = all ? served : served.filter((_, i) => !known[i]);
    if (renewed.length) await registry.renew(renewed.map((key) => key.hash));
    if (all) renewedAllAt = now;
    return { served, renewed };
  };
}

export async function repeat(pass: () => Promise<boolean>): Promise<never> {
  for (;;) {
    const wait = (await pass()) ? EVERY_MS : RETRY_MS;
    // A named import of timers/promises would escape the test's fake timers
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

export function starknetRegistry(config: {
  rpcUrl: string;
  address: string;
  admin: { address: string; privateKey: string };
}): Registry {
  const provider = new RpcProvider({ nodeUrl: config.rpcUrl });
  const admin = new Account({
    provider,
    address: config.admin.address,
    signer: config.admin.privateKey,
  });
  return {
    async isKey(hash) {
      const [valid] = await provider.callContract({
        contractAddress: config.address,
        entrypoint: "is_key",
        calldata: [hash],
      });
      return BigInt(valid!) === 1n;
    },
    async renew(hashes) {
      const { transaction_hash } = await admin.execute(
        hashes.map((hash) => ({
          contractAddress: config.address,
          entrypoint: "renew_key",
          calldata: [hash],
        })),
      );
      const receipt = await provider.waitForTransaction(transaction_hash);
      if (!receipt.isSuccess())
        throw new Error(`renewal ${transaction_hash} failed`);
    },
  };
}
