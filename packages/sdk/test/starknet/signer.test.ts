import { ec, stark, type TypedData, typedData } from "starknet";
import { expect, test } from "vitest";
import { StarkSigner } from "../../src/index.ts";

const ACCOUNT = "0x1";
const MESSAGE: TypedData = {
  types: {
    StarknetDomain: [{ name: "name", type: "shortstring" }],
    Greeting: [{ name: "text", type: "shortstring" }],
  },
  primaryType: "Greeting",
  domain: { name: "test", revision: "1" },
  message: { text: "hello" },
};

test("a signature names its version, key type and public key, and is valid", async () => {
  const privateKey = stark.randomAddress();
  const signer = new StarkSigner(privateKey);

  // Sign a message with the session key
  const signature = await signer.signMessage(MESSAGE, ACCOUNT);

  // Verify the layout the account contract reads, then the signature itself
  const [version, keyType, publicKey, r, s] = stark.formatSignature(signature);
  expect([version, keyType].map(BigInt)).toEqual([1n, 1n]);
  expect(publicKey).toBe(ec.starkCurve.getStarkKey(privateKey));
  const fullPublicKey = stark.getFullPublicKey(privateKey);
  const valid = typedData.verifyMessage(
    MESSAGE,
    [r, s],
    fullPublicKey,
    ACCOUNT,
  );
  expect(valid).toBe(true);
});
