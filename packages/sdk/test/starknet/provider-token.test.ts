import { expect, test } from "vitest";
import { identity, providerKeyHash } from "../../src/index.ts";

const LOGIN = { clientId: "dapp", userId: "123", salt: "0x1" };
const MODULUS = "AQAB";

test("an issuer written with or without https gives the same account and key", () => {
  const long = "https://provider.test";
  const short = "provider.test";

  expect(identity({ issuer: long, ...LOGIN })).toBe(
    identity({ issuer: short, ...LOGIN }),
  );
  expect(providerKeyHash(long, MODULUS)).toBe(providerKeyHash(short, MODULUS));
});
