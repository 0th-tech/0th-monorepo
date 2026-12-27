import { expect, test } from "vitest";
import { parseSeed, userSalt } from "../src/salt.ts";

const SEED = "01".repeat(32);
const DAPP = { issuer: "https://provider.test", clientId: "dapp" };

test("a user always gets the same salt, with the issuer in both spellings", () => {
  // Computed with openssl kdf from the same seed, issuer, client id and user id
  const salt =
    "0x5b1cbec9a1ecf39a51cdd7592a2db839274d88ed37d321a14781c5372878ee";
  const seed = parseSeed(SEED);

  expect(userSalt(seed, DAPP, "123")).toBe(salt);
  expect(userSalt(seed, { ...DAPP, issuer: "provider.test" }, "123")).toBe(
    salt,
  );
  expect(userSalt(seed, DAPP, "124")).not.toBe(salt);
});

test.each(["", "01".repeat(31), "01".repeat(33), "zz".repeat(32)])(
  "the seed %s is refused",
  (seed) => {
    expect(() => parseSeed(seed)).toThrow("SALT_SEED");
  },
);
