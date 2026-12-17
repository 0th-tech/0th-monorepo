import type { ProviderInterface } from "starknet";

export async function waitForSuccess(
  provider: ProviderInterface,
  transactionHash: string,
) {
  const receipt = await provider.waitForTransaction(transactionHash);
  if (receipt.isReverted())
    throw new Error(
      `transaction ${transactionHash} reverted: ${receipt.value.revert_reason}`,
    );
  if (!receipt.isSuccess())
    throw new Error(`transaction ${transactionHash} failed`);
}
