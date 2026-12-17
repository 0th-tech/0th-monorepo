import { loadNetwork } from "@0th/starknet-tooling";
import { constants } from "starknet";
import { expect, test } from "vitest";

test("the node of NETWORK answers with the Sepolia chain id", async () => {
  const { deployer } = await loadNetwork();

  const chainId = await deployer.provider.getChainId();

  expect(chainId).toBe(constants.StarknetChainId.SN_SEPOLIA);
});
