import { deployAccount, getAccount, StarkSigner, waitForSuccess } from "@0th/sdk";
import { loadNetwork, readDeployment } from "@0th/starknet-tooling";
import { type Call, cairo, CallData } from "starknet";
import { expect, test } from "vitest";

// Same address on devnet and Sepolia
const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

// Enough for the fees of a deployment and a transfer on Sepolia, with room for gas price changes
const FUNDING = 3n * 10n ** 17n;
const REFUND = 10n ** 15n;

function transfer(recipient: string, amount: bigint): Call {
  return {
    contractAddress: STRK,
    entrypoint: "transfer",
    calldata: CallData.compile({ recipient, amount: cairo.uint256(amount) }),
  };
}

test("a new account deploys itself with its own funds, then sends STRK back", async () => {
  const { deployer, deploymentFile } = await loadNetwork();
  const { account: accountClass } = await readDeployment(deploymentFile);

  // Use a new random key each run, since an address can be deployed only once
  const account = await getAccount(
    deployer.provider,
    accountClass.classHash,
    new StarkSigner(),
  );

  // Fund the address before deployment, as the user would from another wallet
  const funding = await deployer.execute(transfer(account.address, FUNDING));
  await waitForSuccess(deployer.provider, funding.transaction_hash);

  // The account deploys itself, then signs a transfer
  await deployAccount(account, accountClass.classHash);
  const refund = await account.execute(transfer(deployer.address, REFUND));
  await waitForSuccess(account.provider, refund.transaction_hash);

  // Verify the account sent both transactions
  expect(BigInt(await account.getNonce())).toBe(2n);
});
