import assert from "node:assert/strict";
import { createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { providerKeys } from "../src/keys.ts";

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
).export({ format: "jwk" });

/// A key set served as the provider's JWKS URL serves it
const served = (keys: object[]) =>
  `data:application/json,${encodeURIComponent(JSON.stringify({ keys }))}`;

test("providerKeys hashes the keys the circuit can check, and skips the others", async () => {
  const keys = served([
    { ...key, alg: "RS256" },
    { kty: "EC", alg: "ES256" },
    { ...key, alg: "RS256", e: "Aw" },
  ]);

  assert.deepEqual(await providerKeys(keys), [BigInt(publicValues[1]!)]);
});

test("providerKeys refuses a key set with no key the circuit can check", async () => {
  await assert.rejects(
    providerKeys(served([{ kty: "EC", alg: "ES256" }])),
    /no key the circuit can check/,
  );
});
