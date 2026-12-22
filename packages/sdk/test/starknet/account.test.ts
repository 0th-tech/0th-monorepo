import { RpcProvider } from "starknet";
import { expect, test } from "vitest";
import { getAccount, StarkSigner } from "../../src/index.ts";

const CONFIG = { classHash: "0x1", loginChecker: "0x2" };

test("a user gets the same address with any session key", () => {
  // No request is sent, since the address is computed locally
  const provider = new RpcProvider({ nodeUrl: "http://localhost" });
  const addressOf = (identity: string) =>
    getAccount(provider, CONFIG, identity, new StarkSigner()).address;

  // Each call creates a new random session key
  expect(addressOf("0xa")).toBe(addressOf("0xa"));
  expect(addressOf("0xa")).not.toBe(addressOf("0xb"));
});
