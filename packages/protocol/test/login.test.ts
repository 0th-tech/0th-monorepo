import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import {
  checkCalldata,
  googleKeys,
  identity,
  keyHash,
  limbs,
  loginNonce,
  rsaModulus,
  serializeByteArray,
} from "../src/index.ts";

// The same values are pinned in chains/starknet/contracts/login_checker/src/letter.cairo
test("identity, nonce and key hash match the Cairo checker", () => {
  assert.equal(
    identity("aud", "sub", 1n),
    "0x69040d3478ffb76954013b5b69a3fb0351465df61439739de723317f688f434",
  );
  assert.equal(
    loginNonce(2n, 3n, 4n),
    "0x379475ef7c939ea7223ec12cd98f30d9848548fc1e500cb4deb1866c4504761",
  );
  assert.equal(
    keyHash((1n << 2047n) + 1n),
    "0xce4e4232bed877188e5c25034b49bf95770be1a0ed16d61e692830210a3f7b",
  );
});

test("identity depends on every claim and the salt", () => {
  const base = identity("aud", "sub", 1n);
  assert.notEqual(identity("aud2", "sub", 1n), base);
  assert.notEqual(identity("aud", "sub2", 1n), base);
  assert.notEqual(identity("aud", "sub", 2n), base);
  // A ByteArray carries its length, so moving a byte between claims changes the identity
  assert.notEqual(identity("auds", "ub", 1n), base);
});

test("a ByteArray serializes as Cairo's", () => {
  // 31 bytes fill one word; 2 bytes stay in the pending word
  const text = `${"a".repeat(31)}bc`;
  const [count, word, pending, pendingLength] = serializeByteArray(text);
  assert.equal(count, "0x1");
  assert.equal(BigInt(word!), BigInt(`0x${"61".repeat(31)}`));
  assert.equal(pending, "0x6263");
  assert.equal(pendingLength, "0x2");
});

test("limbs are 24 of 96 bits, lowest first", () => {
  const value = (5n << 96n) + 7n;
  const parts = limbs(value);
  assert.equal(parts.length, 24);
  assert.deepEqual(parts.slice(0, 3), [7n, 5n, 0n]);
});

function letter(nonce: string, exp = 2_000_000_000) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const n = publicKey.export({ format: "jwk" }).n!;
  const b64 = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${b64({ alg: "RS256" })}.${b64({
    iss: "https://accounts.google.com",
    aud: "aud",
    sub: "sub",
    nonce,
    exp,
  })}`;
  const seal = sign("sha256", Buffer.from(signed), privateKey);
  return {
    jwt: `${signed}.${seal.toString("base64url")}`,
    modulus: BigInt(`0x${Buffer.from(n, "base64url").toString("hex")}`),
  };
}

const login = { salt: 1n, deviceKey: 2n, expiry: 0n, randomness: 3n };

test("checkCalldata lays out the checker's arguments", async () => {
  const { jwt, modulus } = letter(loginNonce(2n, 0n, 3n));
  const calldata = await checkCalldata({ jwt, modulus, ...login });
  // signed ByteArray, then modulus (24), hint (864), salt, key, expiry, randomness
  const signedLength = Number(calldata[0]) + 3;
  assert.equal(calldata[signedLength], "0x18");
  assert.equal(calldata[signedLength + 25], "0x360");
  assert.deepEqual(calldata.slice(-4), ["0x1", "0x2", "0x0", "0x3"]);
  assert.equal(calldata.length, signedLength + 1 + 24 + 1 + 864 + 4);
});

test("checkCalldata refuses a letter that names another key", async () => {
  const { jwt, modulus } = letter(loginNonce(9n, 0n, 3n));
  await assert.rejects(
    checkCalldata({ jwt, modulus, ...login }),
    /another device key/,
  );
});

test("checkCalldata refuses an expired letter", async () => {
  const exp = Math.floor(Date.now() / 1000);
  const { jwt, modulus } = letter(loginNonce(2n, 0n, 3n), exp);
  await assert.rejects(checkCalldata({ jwt, modulus, ...login }), /expired/);
});

test("checkCalldata refuses a nonce the checker cannot read", async () => {
  // The right value, but in a form the checker's parse_hex refuses
  const nonce = loginNonce(2n, 0n, 3n);
  for (const other of [
    nonce.toUpperCase().replace("0X", "0x"),
    nonce.replace("0x", "0X"),
    BigInt(nonce).toString(),
  ]) {
    const { jwt, modulus } = letter(other);
    await assert.rejects(
      checkCalldata({ jwt, modulus, ...login }),
      /not lowercase 0x hex/,
    );
  }
});

test("checkCalldata refuses a seal from another key", async () => {
  const { jwt } = letter(loginNonce(2n, 0n, 3n));
  const { modulus } = letter("0x0");
  await assert.rejects(checkCalldata({ jwt, modulus, ...login }));
});

/** A URL that serves these keys as Google's key set URL does */
const served = (keys: object[]) =>
  `data:application/json,${encodeURIComponent(JSON.stringify({ keys }))}`;

function rsaKey(kid: string, modulusLength = 2048) {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength });
  return { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256" };
}

test("googleKeys keeps the keys the login checker can use and skips the others", async () => {
  const key = rsaKey("good");
  const keys = await googleKeys(
    served([
      key,
      { kty: "EC", crv: "P-256", kid: "ec", alg: "ES256" },
      { ...key, kid: "e3", e: "Aw" },
      { ...key, kid: "rs512", alg: "RS512" },
      rsaKey("short", 1024),
    ]),
  );

  assert.deepEqual(keys, new Map([["good", rsaModulus(key)]]));
});

test("googleKeys refuses a key set with no key the login checker can use", async () => {
  await assert.rejects(
    googleKeys(served([{ kty: "EC", kid: "ec", alg: "ES256" }])),
    /no key the login checker can use/,
  );
  await assert.rejects(googleKeys(served([])), /no key/);
});
