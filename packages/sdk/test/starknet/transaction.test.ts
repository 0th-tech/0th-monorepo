import type { ProviderInterface } from "starknet";
import { expect, test } from "vitest";
import { waitForSuccess } from "../../src/index.ts";

test("waitForSuccess does not throw when the node fails after the transaction succeeded", async () => {
  // The transaction succeeds, then the node refuses the next request
  const provider = {
    waitForTransaction: async () => ({
      isReverted: () => false,
      isSuccess: () => true,
      value: { block_number: 1 },
    }),
    waitForBlock: async () => {
      throw new Error("429: too many requests");
    },
  } as unknown as ProviderInterface;

  // A dapp that saw a failure here could send the user's transfer twice
  await expect(waitForSuccess(provider, "0x1")).resolves.toBeUndefined();
});

test("waitForSuccess says the result is unknown when the node stops answering", async () => {
  // The transaction is sent, then the node never tells what happened to it
  const provider = {
    waitForTransaction: async () => {
      throw new Error("timed out");
    },
  } as unknown as ProviderInterface;

  // The transaction may have worked, so the error must not say that it failed
  await expect(waitForSuccess(provider, "0x1")).rejects.toThrow(
    "transaction 0x1 was sent, but its result is unknown",
  );
});
