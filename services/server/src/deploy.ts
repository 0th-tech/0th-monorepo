import { type Account, RpcError, num } from "starknet";

export const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

// A login costs about 1.3 STRK, but the gateway wants 3 times that in the balance
export const LOGIN_FUNDING = 5n * 10n ** 18n;

async function isDeployed(payer: Account, address: string): Promise<boolean> {
  try {
    await payer.provider.getClassHashAt(address);
    return true;
  } catch (e) {
    if (e instanceof RpcError && e.isType("CONTRACT_NOT_FOUND")) return false;
    throw e;
  }
}

// Deploy and funding in one transaction, so a failed deploy funds nothing
async function deployAccount(
  payer: Account,
  accountClass: string,
  loginChecker: string,
  identity: string,
): Promise<string> {
  // Not unique, so the address does not depend on the payer
  const { calls, addresses } = payer.deployer.buildDeployerCall(
    {
      classHash: accountClass,
      salt: identity,
      unique: false,
      constructorCalldata: [identity, loginChecker],
    },
    payer.address,
  );
  const address = addresses[0]!;
  if (await isDeployed(payer, address)) return address;
  try {
    const { transaction_hash } = await payer.execute([
      ...calls,
      {
        contractAddress: STRK,
        entrypoint: "transfer",
        calldata: [address, num.toHex(LOGIN_FUNDING), "0x0"],
      },
    ]);
    const receipt = await payer.provider.waitForTransaction(transaction_hash);
    if (!receipt.isSuccess())
      throw new Error(`deploy ${transaction_hash} failed`);
  } catch (e) {
    // The first check may have read a lagging RPC node
    if (await isDeployed(payer, address)) return address;
    throw e;
  }
  return address;
}

// One at a time, as each deploy takes the payer's next nonce
export function accountDeployer(
  payer: Account,
  accountClass: string,
  loginChecker: string,
): (identity: string) => Promise<string> {
  let last: Promise<unknown> = Promise.resolve();
  return (identity) => {
    const deploy = last.then(() =>
      deployAccount(payer, accountClass, loginChecker, identity),
    );
    last = deploy.catch(() => {});
    return deploy;
  };
}
