import assert from "node:assert/strict";
import { createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type ProviderKey, keyHash } from "../src/key.ts";

const publicValues: string[] = JSON.parse(
  readFileSync(
    new URL("../../../circuit/release/public.json", import.meta.url),
    "utf8",
  ),
);

// The test provider key, whose hash is in the circuit's release
const key = createPublicKey(
  readFileSync(
    new URL("../../../circuit/fixtures/test_rsa_key.pem", import.meta.url),
  ),
).export({ format: "jwk" }) as ProviderKey;

test("keyHash gives the key hash the circuit's release proves", () => {
  assert.equal(keyHash(key), BigInt(publicValues[1]!));
});

test("keyHash refuses a key the circuit cannot check", () => {
  const modulus = Uint8Array.fromBase64(key.n!, { alphabet: "base64url" });

  assert.throws(() => keyHash({ ...key, kty: "EC" }), /not an RSA/);
  assert.throws(() => keyHash({ ...key, e: "Aw" }), /exponent is not 65537/);
  assert.throws(
    () =>
      keyHash({
        ...key,
        n: modulus.subarray(0, 128).toBase64({ alphabet: "base64url" }),
      }),
    /not 2048 bits: 1024/,
  );
});
