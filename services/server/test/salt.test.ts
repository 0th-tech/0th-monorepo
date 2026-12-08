import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalJWKSet, errors, exportJWK } from "jose";
import { readLetter, saltFrom } from "../src/salt.ts";
import { CLIENT_ID, SUB, google, letter, stranger } from "./letters.ts";

const keys = createLocalJWKSet({ keys: [await exportJWK(google.publicKey)] });
const SEED = Uint8Array.from({ length: 32 }, (_, i) => i);

test("saltFrom gives each seed, dapp and user their own salt", () => {
  const salt = saltFrom(SEED, CLIENT_ID, SUB);

  // HKDF-SHA256 computed apart, by RFC 5869 on Python's hmac. A change of this value moves every
  // account to another address
  assert.equal(
    salt,
    0xc9d78b6d04addb5202204eff63cb0b39ac6d0358a3f70c1c18bf1bd23299cen,
  );
  assert.notEqual(
    saltFrom(
      SEED.map((b) => b ^ 1),
      CLIENT_ID,
      SUB,
    ),
    salt,
  );
  assert.notEqual(saltFrom(SEED, "other dapp", SUB), salt);
  assert.notEqual(saltFrom(SEED, CLIENT_ID, "other user"), salt);
});

test("readLetter returns the sub of a letter Google sealed, and its key", async () => {
  const { sub, key } = await readLetter(keys, CLIENT_ID, await letter());

  assert.equal(sub, SUB);
  assert.deepEqual(await exportJWK(key), await exportJWK(google.publicKey));
});

test("readLetter accepts Google's issuer without its scheme", async () => {
  const jwt = await letter({ iss: "accounts.google.com" });

  assert.equal((await readLetter(keys, CLIENT_ID, jwt)).sub, SUB);
});

const refused = [
  ["sealed by another key", { key: stranger.privateKey }, /signature/],
  ["for another dapp", { aud: "other dapp" }, /"aud" claim/],
  ["from another issuer", { iss: "https://example.com" }, /"iss" claim/],
  ["that has expired", { expiresIn: -3600 }, /"exp" claim/],
  ["with no sub", { sub: undefined }, /letter has no sub/],
] as const;

for (const [name, change, error] of refused)
  test(`readLetter refuses a letter ${name}`, async () => {
    const jwt = await letter(change);

    await assert.rejects(readLetter(keys, CLIENT_ID, jwt), {
      status: 403,
      message: error,
    });
  });

test("readLetter fails without refusing the letter when Google's keys cannot be fetched", async () => {
  const unreachable = async () => {
    throw new errors.JWKSTimeout();
  };

  await assert.rejects(
    readLetter(unreachable, CLIENT_ID, await letter()),
    errors.JWKSTimeout,
  );
});
