import type { ProviderInterface } from "starknet";

export async function waitForSuccess(
  provider: ProviderInterface,
  transactionHash: string,
) {
  // Nodes behind one address can lag, so some answer that a sent transaction does not exist
  const receipt = await provider
    .waitForTransaction(transactionHash, { lifeCycleRetries: 30 })
    .catch((cause) => {
      throw new Error(
        `transaction ${transactionHash} was sent, but its result is unknown. Check it before sending again`,
        { cause },
      );
    });
  if (receipt.isReverted())
    throw new Error(
      `transaction ${transactionHash} reverted: ${receipt.value.revert_reason}`,
    );
  if (!receipt.isSuccess())
    throw new Error(`transaction ${transactionHash} failed`);
  // Wait one more block, so a node that lags by one also knows the transaction
  // The transaction already succeeded, so an error here is ignored
  await provider
    .waitForBlock(receipt.value.block_number + 1, 1000)
    .catch(() => {});
}
